/**
 * DjaCo Coffee - Local QR Code Generator, QRIS Dynamic Builder & Thermal Receipt Renderer
 * 100% Client-side (zero external API dependency, works offline, ISO/IEC 18004 compliant).
 * Core QR algorithm based on Project Nayuki QR Code Generator (MIT License).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.DjaCoQR = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ---------------- ISO/IEC 18004 QR CODE ENCODER ----------------
  const MIN_VERSION = 1;
  const MAX_VERSION = 40;
  const PENALTY_N1 = 3;
  const PENALTY_N2 = 3;
  const PENALTY_N3 = 40;
  const PENALTY_N4 = 10;

  const ECC_CODEWORDS_PER_BLOCK = [
    [-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30], // Low
    [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28], // Medium
    [-1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30], // Quartile
    [-1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30]  // High
  ];

  const NUM_ERROR_CORRECTION_BLOCKS = [
    [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25], // Low
    [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49], // Medium
    [-1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68], // Quartile
    [-1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81]  // High
  ];

  const ECC_LEVELS = {
    L: { ordinal: 0, formatBits: 1 },
    M: { ordinal: 1, formatBits: 0 },
    Q: { ordinal: 2, formatBits: 3 },
    H: { ordinal: 3, formatBits: 2 }
  };

  const ALPHANUMERIC_CHARSET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';

  function appendBits(val, len, bb) {
    for (let i = len - 1; i >= 0; i--) {
      bb.push((val >>> i) & 1);
    }
  }

  function getBit(x, i) {
    return ((x >>> i) & 1) !== 0;
  }

  function toUtf8Bytes(str) {
    const encoded = encodeURI(str);
    const result = [];
    for (let i = 0; i < encoded.length; i++) {
      if (encoded.charAt(i) !== '%') {
        result.push(encoded.charCodeAt(i));
      } else {
        result.push(parseInt(encoded.substr(i + 1, 2), 16));
        i += 2;
      }
    }
    return result;
  }

  function makeSegment(text) {
    let isAlnum = true;
    for (let i = 0; i < text.length; i++) {
      if (ALPHANUMERIC_CHARSET.indexOf(text.charAt(i)) === -1) {
        isAlnum = false;
        break;
      }
    }
    if (isAlnum) {
      const bb = [];
      let i;
      for (i = 0; i + 2 <= text.length; i += 2) {
        let temp = ALPHANUMERIC_CHARSET.indexOf(text.charAt(i)) * 45;
        temp += ALPHANUMERIC_CHARSET.indexOf(text.charAt(i + 1));
        appendBits(temp, 11, bb);
      }
      if (i < text.length) {
        appendBits(ALPHANUMERIC_CHARSET.indexOf(text.charAt(i)), 6, bb);
      }
      return {
        modeBits: 0x2,
        numChars: text.length,
        bitData: bb,
        charCountBits: (ver) => (ver <= 9 ? 9 : ver <= 26 ? 11 : 13)
      };
    }

    const bytes = toUtf8Bytes(text);
    const bb = [];
    for (let i = 0; i < bytes.length; i++) {
      appendBits(bytes[i], 8, bb);
    }
    return {
      modeBits: 0x4,
      numChars: bytes.length,
      bitData: bb,
      charCountBits: (ver) => (ver <= 9 ? 8 : 16)
    };
  }

  function getNumRawDataModules(ver) {
    let result = (16 * ver + 128) * ver + 64;
    if (ver >= 2) {
      const numAlign = Math.floor(ver / 7) + 2;
      result -= (25 * numAlign - 10) * numAlign - 55;
      if (ver >= 7) result -= 36;
    }
    return result;
  }

  function getNumDataCodewords(ver, ecl) {
    return (
      Math.floor(getNumRawDataModules(ver) / 8) -
      ECC_CODEWORDS_PER_BLOCK[ecl.ordinal][ver] * NUM_ERROR_CORRECTION_BLOCKS[ecl.ordinal][ver]
    );
  }

  function reedSolomonMultiply(x, y) {
    let z = 0;
    for (let i = 7; i >= 0; i--) {
      z = (z << 1) ^ ((z >>> 7) * 0x11d);
      z ^= ((y >>> i) & 1) * x;
    }
    return z;
  }

  function reedSolomonComputeDivisor(degree) {
    const result = new Array(degree).fill(0);
    result[degree - 1] = 1;
    let root = 1;
    for (let i = 0; i < degree; i++) {
      for (let j = 0; j < result.length; j++) {
        result[j] = reedSolomonMultiply(result[j], root);
        if (j + 1 < result.length) result[j] ^= result[j + 1];
      }
      root = reedSolomonMultiply(root, 0x02);
    }
    return result;
  }

  function reedSolomonComputeRemainder(data, divisor) {
    const result = divisor.map(() => 0);
    for (let i = 0; i < data.length; i++) {
      const factor = data[i] ^ result.shift();
      result.push(0);
      for (let j = 0; j < divisor.length; j++) {
        result[j] ^= reedSolomonMultiply(divisor[j], factor);
      }
    }
    return result;
  }

  function getAlignmentPatternPositions(ver) {
    if (ver === 1) return [];
    const numAlign = Math.floor(ver / 7) + 2;
    const step = ver === 32 ? 26 : Math.ceil((ver * 4 + 4) / (numAlign * 2 - 2)) * 2;
    const result = [6];
    for (let pos = ver * 4 + 10; result.length < numAlign; pos -= step) {
      result.splice(1, 0, pos);
    }
    return result;
  }

  function encodeQRMatrix(text, eccName) {
    const ecl = ECC_LEVELS[String(eccName || 'M').toUpperCase()] || ECC_LEVELS.M;
    const seg = makeSegment(String(text || ''));

    // Find smallest version that fits
    let version = -1;
    for (let v = MIN_VERSION; v <= MAX_VERSION; v++) {
      const capBits = getNumDataCodewords(v, ecl) * 8;
      const ccBits = seg.charCountBits(v);
      if (seg.numChars < (1 << ccBits)) {
        const usedBits = 4 + ccBits + seg.bitData.length;
        if (usedBits <= capBits) {
          version = v;
          break;
        }
      }
    }
    if (version === -1) throw new Error('Data terlalu panjang untuk QR Code');

    // Build data bit stream
    const bb = [];
    appendBits(seg.modeBits, 4, bb);
    appendBits(seg.numChars, seg.charCountBits(version), bb);
    for (let i = 0; i < seg.bitData.length; i++) bb.push(seg.bitData[i]);

    const dataCapacityBits = getNumDataCodewords(version, ecl) * 8;
    appendBits(0, Math.min(4, dataCapacityBits - bb.length), bb);
    appendBits(0, (8 - (bb.length % 8)) % 8, bb);

    for (let padByte = 0xec; bb.length < dataCapacityBits; padByte ^= 0xec ^ 0x11) {
      appendBits(padByte, 8, bb);
    }

    const dataCodewords = new Array(Math.ceil(bb.length / 8)).fill(0);
    for (let i = 0; i < bb.length; i++) {
      dataCodewords[i >>> 3] |= bb[i] << (7 - (i & 7));
    }

    // Add ECC and interleave blocks
    const numBlocks = NUM_ERROR_CORRECTION_BLOCKS[ecl.ordinal][version];
    const blockEccLen = ECC_CODEWORDS_PER_BLOCK[ecl.ordinal][version];
    const rawCodewords = Math.floor(getNumRawDataModules(version) / 8);
    const numShortBlocks = numBlocks - (rawCodewords % numBlocks);
    const shortBlockLen = Math.floor(rawCodewords / numBlocks);

    const blocks = [];
    const rsDiv = reedSolomonComputeDivisor(blockEccLen);
    let k = 0;
    for (let i = 0; i < numBlocks; i++) {
      const datLen = shortBlockLen - blockEccLen + (i < numShortBlocks ? 0 : 1);
      const dat = dataCodewords.slice(k, k + datLen);
      k += datLen;
      const ecc = reedSolomonComputeRemainder(dat, rsDiv);
      if (i < numShortBlocks) dat.push(0);
      blocks.push(dat.concat(ecc));
    }

    const allCodewords = [];
    for (let i = 0; i < blocks[0].length; i++) {
      for (let j = 0; j < blocks.length; j++) {
        if (i !== shortBlockLen - blockEccLen || j >= numShortBlocks) {
          allCodewords.push(blocks[j][i]);
        }
      }
    }

    // Initialize matrix
    const size = version * 4 + 17;
    const modules = Array.from({ length: size }, () => new Array(size).fill(false));
    const isFunction = Array.from({ length: size }, () => new Array(size).fill(false));

    function setFunctionModule(x, y, isDark) {
      modules[y][x] = isDark;
      isFunction[y][x] = true;
    }

    // Timing patterns
    for (let i = 0; i < size; i++) {
      setFunctionModule(6, i, i % 2 === 0);
      setFunctionModule(i, 6, i % 2 === 0);
    }

    // Finder patterns
    function drawFinder(cx, cy) {
      for (let dy = -4; dy <= 4; dy++) {
        for (let dx = -4; dx <= 4; dx++) {
          const dist = Math.max(Math.abs(dx), Math.abs(dy));
          const xx = cx + dx;
          const yy = cy + dy;
          if (xx >= 0 && xx < size && yy >= 0 && yy < size) {
            setFunctionModule(xx, yy, dist !== 2 && dist !== 4);
          }
        }
      }
    }
    drawFinder(3, 3);
    drawFinder(size - 4, 3);
    drawFinder(3, size - 4);

    // Alignment patterns
    const alignPos = getAlignmentPatternPositions(version);
    const numAlign = alignPos.length;
    for (let i = 0; i < numAlign; i++) {
      for (let j = 0; j < numAlign; j++) {
        if (
          !(
            (i === 0 && j === 0) ||
            (i === 0 && j === numAlign - 1) ||
            (i === numAlign - 1 && j === 0)
          )
        ) {
          const cx = alignPos[i];
          const cy = alignPos[j];
          for (let dy = -2; dy <= 2; dy++) {
            for (let dx = -2; dx <= 2; dx++) {
              setFunctionModule(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
            }
          }
        }
      }
    }

    // Format bits helper
    function drawFormatBits(mask) {
      const data = (ecl.formatBits << 3) | mask;
      let rem = data;
      for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
      const bits = ((data << 10) | rem) ^ 0x5412;

      for (let i = 0; i <= 5; i++) setFunctionModule(8, i, getBit(bits, i));
      setFunctionModule(8, 7, getBit(bits, 6));
      setFunctionModule(8, 8, getBit(bits, 7));
      setFunctionModule(7, 8, getBit(bits, 8));
      for (let i = 9; i < 15; i++) setFunctionModule(14 - i, 8, getBit(bits, i));

      for (let i = 0; i < 8; i++) setFunctionModule(size - 1 - i, 8, getBit(bits, i));
      for (let i = 8; i < 15; i++) setFunctionModule(8, size - 15 + i, getBit(bits, i));
      setFunctionModule(8, size - 8, true);
    }

    // Version bits
    if (version >= 7) {
      let rem = version;
      for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
      const bits = (version << 12) | rem;
      for (let i = 0; i < 18; i++) {
        const bit = getBit(bits, i);
        const a = size - 11 + (i % 3);
        const b = Math.floor(i / 3);
        setFunctionModule(a, b, bit);
        setFunctionModule(b, a, bit);
      }
    }

    // Reserve format area before placing data
    drawFormatBits(0);

    // Draw data codewords
    let bitIdx = 0;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < size; vert++) {
        for (let j = 0; j < 2; j++) {
          const x = right - j;
          const upward = ((right + 1) & 2) === 0;
          const y = upward ? size - 1 - vert : vert;
          if (!isFunction[y][x] && bitIdx < allCodewords.length * 8) {
            modules[y][x] = getBit(allCodewords[bitIdx >>> 3], 7 - (bitIdx & 7));
            bitIdx++;
          }
        }
      }
    }

    // Mask evaluation
    function applyMask(mask) {
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          if (isFunction[y][x]) continue;
          let invert = false;
          switch (mask) {
            case 0: invert = (x + y) % 2 === 0; break;
            case 1: invert = y % 2 === 0; break;
            case 2: invert = x % 3 === 0; break;
            case 3: invert = (x + y) % 3 === 0; break;
            case 4: invert = (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0; break;
            case 5: invert = ((x * y) % 2) + ((x * y) % 3) === 0; break;
            case 6: invert = (((x * y) % 2) + ((x * y) % 3)) % 2 === 0; break;
            case 7: invert = (((x + y) % 2) + ((x * y) % 3)) % 2 === 0; break;
          }
          if (invert) modules[y][x] = !modules[y][x];
        }
      }
    }

    function finderPenaltyAddHistory(curRunLen, runHistory) {
      if (runHistory[0] === 0) curRunLen += size;
      runHistory.pop();
      runHistory.unshift(curRunLen);
    }

    function finderPenaltyCountPatterns(runHistory) {
      const n = runHistory[1];
      const core =
        n > 0 &&
        runHistory[2] === n &&
        runHistory[3] === n * 3 &&
        runHistory[4] === n &&
        runHistory[5] === n;
      return (
        (core && runHistory[0] >= n * 4 && runHistory[6] >= n ? 1 : 0) +
        (core && runHistory[6] >= n * 4 && runHistory[0] >= n ? 1 : 0)
      );
    }

    function finderPenaltyTerminateAndCount(curColor, curRunLen, runHistory) {
      if (curColor) {
        finderPenaltyAddHistory(curRunLen, runHistory);
        curRunLen = 0;
      }
      curRunLen += size;
      finderPenaltyAddHistory(curRunLen, runHistory);
      return finderPenaltyCountPatterns(runHistory);
    }

    function getPenaltyScore() {
      let result = 0;
      // Adjacent modules in row
      for (let y = 0; y < size; y++) {
        let runColor = false;
        let runX = 0;
        const runHistory = [0, 0, 0, 0, 0, 0, 0];
        for (let x = 0; x < size; x++) {
          if (modules[y][x] === runColor) {
            runX++;
            if (runX === 5) result += PENALTY_N1;
            else if (runX > 5) result++;
          } else {
            finderPenaltyAddHistory(runX, runHistory);
            if (!runColor) result += finderPenaltyCountPatterns(runHistory) * PENALTY_N3;
            runColor = modules[y][x];
            runX = 1;
          }
        }
        result += finderPenaltyTerminateAndCount(runColor, runX, runHistory) * PENALTY_N3;
      }
      // Adjacent modules in column
      for (let x = 0; x < size; x++) {
        let runColor = false;
        let runY = 0;
        const runHistory = [0, 0, 0, 0, 0, 0, 0];
        for (let y = 0; y < size; y++) {
          if (modules[y][x] === runColor) {
            runY++;
            if (runY === 5) result += PENALTY_N1;
            else if (runY > 5) result++;
          } else {
            finderPenaltyAddHistory(runY, runHistory);
            if (!runColor) result += finderPenaltyCountPatterns(runHistory) * PENALTY_N3;
            runColor = modules[y][x];
            runY = 1;
          }
        }
        result += finderPenaltyTerminateAndCount(runColor, runY, runHistory) * PENALTY_N3;
      }
      // 2x2 blocks
      for (let y = 0; y < size - 1; y++) {
        for (let x = 0; x < size - 1; x++) {
          const c = modules[y][x];
          if (c === modules[y][x + 1] && c === modules[y + 1][x] && c === modules[y + 1][x + 1]) {
            result += PENALTY_N2;
          }
        }
      }
      // Balance of dark/light
      let dark = 0;
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          if (modules[y][x]) dark++;
        }
      }
      const total = size * size;
      const k2 = Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1;
      result += k2 * PENALTY_N4;
      return result;
    }

    let minPenalty = Infinity;
    let bestMask = 0;
    for (let mask = 0; mask < 8; mask++) {
      applyMask(mask);
      drawFormatBits(mask);
      const penalty = getPenaltyScore();
      if (penalty < minPenalty) {
        bestMask = mask;
        minPenalty = penalty;
      }
      applyMask(mask); // undo
    }
    applyMask(bestMask);
    drawFormatBits(bestMask);

    return { version, size, modules };
  }

  // ---------------- QRIS DYNAMIC BUILDER (EMVCo / BI STANDARD) ----------------
  function parseTLV(str) {
    const arr = [];
    let i = 0;
    while (i + 4 <= str.length) {
      const id = str.substr(i, 2);
      const len = parseInt(str.substr(i + 2, 2), 10);
      if (isNaN(len) || len < 0 || i + 4 + len > str.length) break;
      const val = str.substr(i + 4, len);
      arr.push({ id, len, val });
      i += 4 + len;
    }
    return arr;
  }

  function buildTLV(arr) {
    return arr.map((x) => x.id + String(x.val.length).padStart(2, '0') + x.val).join('');
  }

  function crc16ccitt(str) {
    let crc = 0xffff;
    for (let i = 0; i < str.length; i++) {
      crc ^= str.charCodeAt(i) << 8;
      for (let j = 0; j < 8; j++) {
        crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) : (crc << 1);
      }
      crc &= 0xffff;
    }
    return crc.toString(16).toUpperCase().padStart(4, '0');
  }

  function buildDynamicQris(staticQris, amount) {
    const cleanStatic = String(staticQris || '').trim();
    const cleanAmount = Math.round(Number(amount) || 0);
    if (!cleanStatic) return '';
    if (cleanAmount <= 0) return cleanStatic;

    const base = cleanStatic.replace(/6304[0-9A-F]{4}$/i, '');
    const arr = parseTLV(base);
    const out = [];
    let has54 = false;

    arr.forEach((x) => {
      if (x.id === '01') {
        out.push({ id: '01', val: '12' }); // Dynamic QRIS
        return;
      }
      if (x.id === '54') {
        out.push({ id: '54', val: String(cleanAmount) });
        has54 = true;
        return;
      }
      if (x.id === '62') {
        // Preserve Tag 62 (e.g. BRI Terminal Label 0703A01); only strip stale SpeedCash bill/ref subtags if present
        const subTags = parseTLV(x.val);
        const keptSubs = subTags.filter((s) => s.id !== '01' && s.id !== '05');
        if (keptSubs.length > 0) {
          out.push({ id: '62', val: buildTLV(keptSubs) });
        }
        return;
      }
      out.push({ id: x.id, val: x.val });
      if (x.id === '53' && !has54) {
        out.push({ id: '54', val: String(cleanAmount) });
        has54 = true;
      }
    });

    const noCrc = buildTLV(out) + '6304';
    return noCrc + crc16ccitt(noCrc);
  }

  // ---------------- CANVAS RENDERERS (QR, QRIS CARD & RECEIPT PNG) ----------------
  function drawQrToCanvas(text, opts) {
    const options = opts || {};
    const targetSize = options.size || 520;
    const quietZone = options.margin != null ? options.margin : 4; // ISO 18004 standard quiet zone = 4 modules
    const ecc = options.ecc || 'M';
    const qr = encodeQRMatrix(text, ecc);
    const totalModules = qr.size + quietZone * 2;
    const scale = Math.max(2, Math.floor(targetSize / totalModules));
    const actualSize = totalModules * scale;

    const canvas = document.createElement('canvas');
    canvas.width = actualSize;
    canvas.height = actualSize;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, actualSize, actualSize);

    ctx.fillStyle = '#000000';
    for (let y = 0; y < qr.size; y++) {
      for (let x = 0; x < qr.size; x++) {
        if (qr.modules[y][x]) {
          ctx.fillRect((x + quietZone) * scale, (y + quietZone) * scale, scale, scale);
        }
      }
    }
    return canvas;
  }

  function toDataURL(text, opts) {
    const canvas = drawQrToCanvas(text, opts);
    return canvas.toDataURL('image/png');
  }

  function renderQrisCardCanvas(qrisPayload, meta) {
    const info = meta || {};
    const merchantName = info.merchantName || 'DJACO COFFEE';
    const nmid = info.nmid || 'ID1026536610425';
    const amountText = info.amountText || 'Rp0';
    const invoiceNo = info.invoiceNo || '';

    const qrCanvas = drawQrToCanvas(qrisPayload, { size: 460, margin: 4, ecc: 'M' });
    const cardW = 600;
    const padX = 40;
    const headerH = 128;
    const footerH = invoiceNo ? 132 : 104;
    const cardH = headerH + qrCanvas.height + 36 + footerH;

    const canvas = document.createElement('canvas');
    canvas.width = cardW;
    canvas.height = cardH;
    const ctx = canvas.getContext('2d');

    // Outer white background
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, cardW, cardH);

    // Top coffee accent header
    ctx.fillStyle = '#3B1F12';
    ctx.fillRect(0, 0, cardW, headerH);

    ctx.textAlign = 'center';
    ctx.fillStyle = '#D9B98C';
    ctx.font = '700 16px "Plus Jakarta Sans", Arial, sans-serif';
    ctx.fillText('QRIS PEMBAYARAN DINAMIS', cardW / 2, 36);

    ctx.fillStyle = '#FFFAF0';
    ctx.font = '800 30px "Outfit", Arial, sans-serif';
    ctx.fillText(merchantName, cardW / 2, 76);

    ctx.fillStyle = '#EAD7BA';
    ctx.font = '600 15px monospace';
    ctx.fillText('NMID: ' + nmid, cardW / 2, 106);

    // Draw crisp QR code centered
    const qrX = Math.round((cardW - qrCanvas.width) / 2);
    const qrY = headerH + 20;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(qrCanvas, qrX, qrY);

    // Footer info
    let y = qrY + qrCanvas.height + 26;
    ctx.fillStyle = '#795D48';
    ctx.font = '700 15px Arial, sans-serif';
    ctx.fillText('TOTAL PEMBAYARAN', cardW / 2, y);

    y += 38;
    ctx.fillStyle = '#1E130C';
    ctx.font = '800 34px "Plus Jakarta Sans", Arial, sans-serif';
    ctx.fillText(amountText, cardW / 2, y);

    if (invoiceNo) {
      y += 28;
      ctx.fillStyle = '#6B4329';
      ctx.font = '600 15px monospace';
      ctx.fillText('Invoice: ' + invoiceNo, cardW / 2, y);
    }

    y += 26;
    ctx.fillStyle = '#8C7365';
    ctx.font = '500 13px Arial, sans-serif';
    ctx.fillText('Scan via BRImo, BCA, Mandiri, GoPay, OVO, DANA, ShopeePay, dll.', cardW / 2, y);

    // Subtle border
    ctx.strokeStyle = '#EAD7BA';
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, cardW - 4, cardH - 4);

    return canvas;
  }

  function wrapCanvasText(ctx, text, maxWidth) {
    const raw = String(text || '');
    if (!raw) return [];
    const words = raw.split(/\s+/);
    const lines = [];
    let current = '';
    for (let i = 0; i < words.length; i++) {
      const test = current ? current + ' ' + words[i] : words[i];
      if (ctx.measureText(test).width > maxWidth && current) {
        lines.push(current);
        current = words[i];
      } else {
        current = test;
      }
    }
    if (current) lines.push(current);
    return lines;
  }

  function renderReceiptCanvas(order, opts) {
    const options = opts || {};
    const rupiahFn = options.rupiah || ((n) => 'Rp' + Number(n || 0).toLocaleString('id-ID'));
    const qrisPayload = options.qrisPayload || '';
    const nmid = options.nmid || 'ID1026536610425';
    const merchantName = options.merchantName || 'DJACO COFFEE';
    const includeQr = Boolean(qrisPayload && String(order.paymentMethod || '').toUpperCase() === 'QRIS');

    const W = 576;
    const padX = 32;
    const contentW = W - padX * 2;
    const lineH = 26;

    // Offscreen measurement canvas
    const measureCanvas = document.createElement('canvas');
    const mctx = measureCanvas.getContext('2d');

    const rawItems = Array.isArray(order.items) ? order.items : [];
    const totalVal = Number(order.total != null ? order.total : (order.netSales || 0));
    const orderDateStr = order.createdAt
      ? new Date(order.createdAt).toLocaleString('id-ID')
      : (order.date ? new Date(order.date).toLocaleString('id-ID') : new Date().toLocaleString('id-ID'));
    const isCompleted = String(order.status || '').toLowerCase() === 'completed';
    const isCancelled = String(order.status || '').toLowerCase() === 'cancelled';
    const displayStatus = isCompleted ? 'LUNAS / SELESAI' : (isCancelled ? 'DIBATALKAN' : (order.status || 'PENDING'));

    // Pre-layout items to compute exact height
    mctx.font = '700 20px "Courier New", monospace';
    const priceColW = 160;
    const nameColW = contentW - priceColW - 12;

    const layoutItems = rawItems.map((it) => {
      const itName = (it.name || it.productName || 'Item Menu') + ' x' + (it.qty || 1);
      const itSub = Number(
        it.subtotal != null && it.subtotal > 0
          ? it.subtotal
          : Number(it.unitPrice || 0) * Number(it.qty || 1)
      );
      mctx.font = '700 20px "Courier New", monospace';
      const nameLines = wrapCanvasText(mctx, itName, nameColW);
      mctx.font = '500 16px "Courier New", monospace';
      const optLines = it.optionsText ? wrapCanvasText(mctx, it.optionsText, nameColW) : [];
      const noteLines = it.itemNote ? wrapCanvasText(mctx, 'Note: ' + it.itemNote, nameColW) : [];
      return { nameLines, optLines, noteLines, priceStr: rupiahFn(itSub) };
    });

    mctx.font = 'italic 17px "Courier New", monospace';
    const orderNoteLines = order.notes ? wrapCanvasText(mctx, 'Catatan: ' + order.notes, contentW) : [];

    let qrCanvas = null;
    if (includeQr) {
      qrCanvas = drawQrToCanvas(qrisPayload, { size: 320, margin: 4, ecc: 'M' });
    }

    // Calculate total canvas height
    let H = 40; // top padding
    H += 38; // Title
    H += 22; // Subtitle
    H += 18; // divider
    H += 4 * lineH; // Invoice, Date, Customer, Status
    H += 18; // divider

    if (layoutItems.length === 0) {
      H += lineH + 8;
    } else {
      layoutItems.forEach((it) => {
        H += Math.max(1, it.nameLines.length) * 24;
        H += it.optLines.length * 20;
        H += it.noteLines.length * 20;
        H += 14;
      });
    }

    H += 16; // divider
    H += lineH * 2; // Subtotal, Metode
    H += 10;
    H += 36; // TOTAL
    H += 16; // divider

    if (orderNoteLines.length > 0) {
      H += orderNoteLines.length * 22 + 12;
    }

    if (qrCanvas) {
      H += 20 + 26 + 22 + 14 + qrCanvas.height + 26;
    }

    H += 24 + 28 + 36; // Thank you + bottom padding

    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');

    // Pure white thermal receipt background
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, W, H);

    function drawDashed(yPos, heavy) {
      ctx.save();
      ctx.beginPath();
      ctx.setLineDash(heavy ? [8, 5] : [5, 5]);
      ctx.strokeStyle = heavy ? '#1E130C' : '#999999';
      ctx.lineWidth = heavy ? 2 : 1.2;
      ctx.moveTo(padX, yPos);
      ctx.lineTo(W - padX, yPos);
      ctx.stroke();
      ctx.restore();
    }

    let y = 44;

    // Header
    ctx.textAlign = 'center';
    ctx.fillStyle = '#1E130C';
    ctx.font = '800 32px "Courier New", monospace';
    ctx.fillText(merchantName, W / 2, y);
    y += 26;
    ctx.fillStyle = '#555555';
    ctx.font = '600 16px "Courier New", monospace';
    ctx.fillText('Struk Pembelian Resmi', W / 2, y);
    y += 18;
    drawDashed(y, true);
    y += 26;

    // Meta rows
    const metaRows = [
      ['Invoice', String(order.invoiceNo || '-')],
      ['Tanggal', orderDateStr],
      ['Pembeli', String(order.customerName || '-')],
      ['Status', displayStatus]
    ];
    metaRows.forEach(([k, v]) => {
      ctx.textAlign = 'left';
      ctx.fillStyle = '#444444';
      ctx.font = '600 18px "Courier New", monospace';
      ctx.fillText(k, padX, y);

      ctx.textAlign = 'right';
      ctx.fillStyle = k === 'Status'
        ? (isCompleted ? '#2E7D32' : isCancelled ? '#C62828' : '#B45309')
        : '#111111';
      ctx.font = '700 18px "Courier New", monospace';
      ctx.fillText(v, W - padX, y);
      y += lineH;
    });

    y += 2;
    drawDashed(y, false);
    y += 24;

    // Items
    if (layoutItems.length === 0) {
      ctx.textAlign = 'center';
      ctx.fillStyle = '#777777';
      ctx.font = 'italic 18px "Courier New", monospace';
      ctx.fillText('(Detail item tidak tersedia)', W / 2, y);
      y += lineH;
    } else {
      layoutItems.forEach((it) => {
        const startY = y;
        ctx.textAlign = 'left';
        ctx.fillStyle = '#111111';
        ctx.font = '700 20px "Courier New", monospace';
        it.nameLines.forEach((ln) => {
          ctx.fillText(ln, padX, y);
          y += 24;
        });

        // Right-aligned price on first line
        ctx.textAlign = 'right';
        ctx.fillStyle = '#111111';
        ctx.font = '700 20px "Courier New", monospace';
        ctx.fillText(it.priceStr, W - padX, startY);

        ctx.textAlign = 'left';
        ctx.fillStyle = '#555555';
        ctx.font = '500 16px "Courier New", monospace';
        it.optLines.forEach((ln) => {
          ctx.fillText(ln, padX, y);
          y += 20;
        });

        ctx.fillStyle = '#AD3D2B';
        it.noteLines.forEach((ln) => {
          ctx.fillText(ln, padX, y);
          y += 20;
        });

        y += 10;
      });
    }

    drawDashed(y, false);
    y += 24;

    // Summary
    ctx.textAlign = 'left';
    ctx.fillStyle = '#333333';
    ctx.font = '600 19px "Courier New", monospace';
    ctx.fillText('Subtotal', padX, y);
    ctx.textAlign = 'right';
    ctx.font = '700 19px "Courier New", monospace';
    ctx.fillText(rupiahFn(totalVal), W - padX, y);
    y += lineH;

    ctx.textAlign = 'left';
    ctx.font = '600 19px "Courier New", monospace';
    ctx.fillText('Metode Bayar', padX, y);
    ctx.textAlign = 'right';
    ctx.font = '700 19px "Courier New", monospace';
    ctx.fillText(String(order.paymentMethod || '-'), W - padX, y);
    y += lineH + 4;

    // Grand total
    ctx.textAlign = 'left';
    ctx.fillStyle = '#000000';
    ctx.font = '800 26px "Courier New", monospace';
    ctx.fillText('TOTAL', padX, y);
    ctx.textAlign = 'right';
    ctx.fillText(rupiahFn(totalVal), W - padX, y);
    y += 18;

    drawDashed(y, true);
    y += 22;

    if (orderNoteLines.length > 0) {
      ctx.textAlign = 'left';
      ctx.fillStyle = '#444444';
      ctx.font = 'italic 17px "Courier New", monospace';
      orderNoteLines.forEach((ln) => {
        ctx.fillText(ln, padX, y);
        y += 22;
      });
      y += 8;
    }

    // Embedded QRIS section if payment method is QRIS
    if (qrCanvas) {
      y += 8;
      ctx.textAlign = 'center';
      ctx.fillStyle = '#1E130C';
      ctx.font = '800 20px "Courier New", monospace';
      ctx.fillText('SCAN QRIS PEMBAYARAN', W / 2, y);
      y += 22;
      ctx.fillStyle = '#555555';
      ctx.font = '600 15px "Courier New", monospace';
      ctx.fillText('NMID: ' + nmid + ' | ' + rupiahFn(totalVal), W / 2, y);
      y += 14;
      const qrX = Math.round((W - qrCanvas.width) / 2);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(qrCanvas, qrX, y);
      y += qrCanvas.height + 24;
    }

    // Thank you footer
    y += 8;
    ctx.textAlign = 'center';
    ctx.fillStyle = '#1E130C';
    ctx.font = '700 19px "Courier New", monospace';
    ctx.fillText('Terima Kasih Atas Kunjungan Anda!', W / 2, y);
    y += 24;
    ctx.fillStyle = '#666666';
    ctx.font = '500 15px "Courier New", monospace';
    ctx.fillText('djaco.web.id | @djaco_coffee', W / 2, y);

    return canvas;
  }

  function downloadCanvasAsPng(canvas, filename) {
    return new Promise((resolve, reject) => {
      try {
        if (canvas.toBlob) {
          canvas.toBlob((blob) => {
            if (!blob) {
              // Fallback to data URL
              const a = document.createElement('a');
              a.href = canvas.toDataURL('image/png');
              a.download = filename;
              document.body.appendChild(a);
              a.click();
              a.remove();
              resolve();
              return;
            }
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = filename;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1500);
            resolve();
          }, 'image/png');
        } else {
          const a = document.createElement('a');
          a.href = canvas.toDataURL('image/png');
          a.download = filename;
          document.body.appendChild(a);
          a.click();
          a.remove();
          resolve();
        }
      } catch (err) {
        reject(err);
      }
    });
  }

  return {
    encodeQRMatrix,
    parseTLV,
    buildTLV,
    crc16ccitt,
    buildDynamicQris,
    drawQrToCanvas,
    toDataURL,
    renderQrisCardCanvas,
    renderReceiptCanvas,
    downloadCanvasAsPng
  };
});
