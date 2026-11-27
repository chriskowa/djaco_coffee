// ---------------- INGREDIENTS & HPP CALCULATOR LOGIC ----------------
    function renderIngredientsGrid() {
      const q = (document.getElementById('ingredientSearch')?.value || '').toLowerCase();
      const tbody = document.getElementById('ingredientsTableBody');
      const badge = document.getElementById('ingredientCountBadge');
      if (!tbody) return;

      const filtered = ingredients.filter(i =>
        (i.name || '').toLowerCase().includes(q) ||
        (i.code || '').toLowerCase().includes(q)
      );

      if (badge) badge.innerText = `${filtered.length} Bahan`;

      if (filtered.length === 0) {
        tbody.innerHTML = `<tr><td colspan="7" style="text-align:center; padding:30px; color:#888;">Belum ada bahan baku atau tidak ditemukan.</td></tr>`;
      } else {
        tbody.innerHTML = filtered.map(i => {
          const stock = Number(i.stock || 0);
          const minStock = Number(i.minStock || 0);
          let statusBadge = '<span class="status-badge status-completed" style="font-size:11px;">Aman</span>';
          if (stock <= 0) {
            statusBadge = '<span class="status-badge status-cancelled" style="font-size:11px;">Habis</span>';
          } else if (stock <= minStock) {
            statusBadge = '<span class="status-badge" style="background:#fef3c7; color:#b45309; font-size:11px;">Menipis</span>';
          }

          return `
            <tr style="border-bottom:1px solid #ead7ba;">
              <td style="padding:12px 14px;"><code>${esc(i.code)}</code></td>
              <td style="padding:12px 14px; font-weight:700; color:var(--dark);">${esc(i.name)}</td>
              <td style="padding:12px 14px;">${esc(i.unit)}</td>
              <td style="padding:12px 14px; font-weight:800; color:var(--coffee);">${rupiah(i.costPerUnit)} / ${esc(i.unit)}</td>
              <td style="padding:12px 14px; font-weight:700;">${stock.toLocaleString('id-ID')} ${esc(i.unit)}</td>
              <td style="padding:12px 14px;">${statusBadge}</td>
              <td style="padding:12px 14px; text-align:right;">
                <div style="display:inline-flex; gap:6px;">
                  <button class="btn btn-outline btn-sm" onclick="openRestockModal(${i.id})" title="Restock Beli Bahan"><i class="fa-solid fa-cart-plus"></i> Beli</button>
                  <button class="btn btn-outline btn-sm" onclick="openAddIngredientModal(${i.id})" title="Edit"><i class="fa-solid fa-pencil"></i></button>
                  <button class="btn btn-danger btn-sm" onclick="deleteIngredient(${i.id})" title="Hapus"><i class="fa-solid fa-trash"></i></button>
                </div>
              </td>
            </tr>
          `;
        }).join('');
      }

      renderRecipesTable();
    }

    function filterIngredients() {
      renderIngredientsGrid();
    }

    function openAddIngredientModal(id = null) {
      const modal = document.getElementById('ingredientModalOverlay');
      const form = document.getElementById('ingredientForm');
      const title = document.getElementById('ingredientModalTitle');
      form.reset();

      if (id) {
        const item = ingredients.find(i => i.id === id);
        if (!item) return;
        title.innerText = 'Edit Bahan Baku';
        document.getElementById('ing-id').value = item.id;
        document.getElementById('ing-code').value = item.code;
        document.getElementById('ing-name').value = item.name;
        document.getElementById('ing-unit').value = item.unit;
        document.getElementById('ing-cost').value = item.costPerUnit;
        document.getElementById('ing-stock').value = item.stock;
        document.getElementById('ing-min-stock').value = item.minStock;
      } else {
        title.innerText = 'Tambah Bahan Baku Baru';
        document.getElementById('ing-id').value = '0';
        document.getElementById('ing-code').value = 'RAW-' + Math.random().toString(36).substring(2, 6).toUpperCase();
      }

      modal.classList.add('show');
    }

    function closeIngredientModal() {
      document.getElementById('ingredientModalOverlay').classList.remove('show');
    }

    async function saveIngredientForm(event) {
      event.preventDefault();
      const btn = document.getElementById('saveIngredientBtn');
      btn.disabled = true;
      btn.innerText = 'Menyimpan...';

      const payload = {
        id: Number(document.getElementById('ing-id').value),
        code: document.getElementById('ing-code').value.trim(),
        name: document.getElementById('ing-name').value.trim(),
        unit: document.getElementById('ing-unit').value,
        costPerUnit: Number(document.getElementById('ing-cost').value),
        stock: Number(document.getElementById('ing-stock').value),
        minStock: Number(document.getElementById('ing-min-stock').value || 0)
      };

      try {
        await apiPost('saveingredient', payload);
        showToast('Bahan baku berhasil disimpan');
        closeIngredientModal();
        await reloadData();
      } catch (err) {
        console.error(err);
        showToast(err.message || 'Gagal menyimpan bahan baku', true);
      } finally {
        btn.disabled = false;
        btn.innerText = 'Simpan Bahan';
      }
    }

    async function deleteIngredient(id) {
      if (!confirm('Apakah Anda yakin ingin menghapus bahan baku ini? Resep yang menggunakannya akan ikut terhapus.')) return;
      try {
        await apiPost('deleteingredient', { id });
        showToast('Bahan baku berhasil dihapus');
        await reloadData();
      } catch (err) {
        console.error(err);
        showToast(err.message || 'Gagal menghapus bahan', true);
      }
    }

    // ---------------- RESTOCK & MOVING AVERAGE LOGIC ----------------
    function openRestockModal(ingredientId = null) {
      const modal = document.getElementById('restockModalOverlay');
      const select = document.getElementById('restock-ing-id');
      const form = document.getElementById('restockForm');
      form.reset();

      select.innerHTML = '<option value="">-- Pilih Bahan Baku --</option>' + ingredients.map(i =>
        `<option value="${i.id}">${esc(i.name)} (${esc(i.code)}) - ${esc(i.unit)}</option>`
      ).join('');

      document.getElementById('restock-date').value = new Date().toISOString().split('T')[0];
      document.getElementById('restock-preview').style.display = 'none';

      if (ingredientId) {
        select.value = ingredientId;
      } else if (ingredients.length > 0) {
        select.value = ingredients[0].id;
      }

      onRestockIngredientChange();
      modal.classList.add('show');
    }

    function closeRestockModal() {
      document.getElementById('restockModalOverlay').classList.remove('show');
    }

    function onRestockIngredientChange() {
      const select = document.getElementById('restock-ing-id');
      const id = Number(select.value);
      const ing = ingredients.find(i => i.id === id);

      if (ing) {
        document.getElementById('restock-current-stock').innerText = `${Number(ing.stock).toLocaleString('id-ID')} ${ing.unit}`;
        document.getElementById('restock-current-cost').innerText = `${rupiah(ing.costPerUnit)} / ${ing.unit}`;
      } else {
        document.getElementById('restock-current-stock').innerText = '-';
        document.getElementById('restock-current-cost').innerText = '-';
      }
      calcRestockUnitCost();
    }

    function calcRestockUnitCost() {
      const select = document.getElementById('restock-ing-id');
      const ing = ingredients.find(i => i.id === Number(select.value));
      const qty = Number(document.getElementById('restock-qty').value || 0);
      const totalCost = Number(document.getElementById('restock-total-cost').value || 0);
      const preview = document.getElementById('restock-preview');

      if (!ing || qty <= 0 || totalCost <= 0) {
        preview.style.display = 'none';
        return;
      }

      const unitCost = totalCost / qty;
      const oldStock = Number(ing.stock || 0);
      const oldCost = Number(ing.costPerUnit || 0);
      const newStock = oldStock + qty;
      const movingAvg = newStock > 0 ? ((oldStock * oldCost) + totalCost) / newStock : unitCost;

      document.getElementById('restock-new-unit-cost').innerText = rupiah(unitCost);
      document.getElementById('restock-avg-cost').innerText = rupiah(movingAvg);
      preview.style.display = 'block';
    }

    async function saveRestockForm(event) {
      event.preventDefault();
      const btn = document.getElementById('saveRestockBtn');
      btn.disabled = true;
      btn.innerText = 'Menyimpan...';

      const payload = {
        ingredientId: Number(document.getElementById('restock-ing-id').value),
        quantity: Number(document.getElementById('restock-qty').value),
        totalCost: Number(document.getElementById('restock-total-cost').value),
        supplier: document.getElementById('restock-supplier').value.trim() || 'Supplier',
        purchasedAt: document.getElementById('restock-date').value,
        recordExpense: document.getElementById('restock-record-expense').checked
      };

      try {
        await apiPost('restockingredient', payload);
        showToast('Restock berhasil dicatat dan HPP produk telah diperbarui!');
        closeRestockModal();
        await reloadData();
      } catch (err) {
        console.error(err);
        showToast(err.message || 'Gagal mencatat restock', true);
      } finally {
        btn.disabled = false;
        btn.innerText = 'Simpan Pembelian';
      }
    }

    // ---------------- RECIPES (BOM) & LIVE HPP CALCULATOR ----------------
    function renderRecipesTable() {
      const tbody = document.getElementById('recipesTableBody');
      if (!tbody) return;

      tbody.innerHTML = products.map(p => {
        const prodRecipes = recipes.filter(r => String(r.productId) === String(p.id));
        const cogs = Number(p.cogs || 0);
        const price = Number(p.price || 0);
        const margin = price - cogs;
        const marginPct = price > 0 ? Math.round((margin / price) * 100) : 0;

        return `
          <tr style="border-bottom:1px solid #ead7ba;">
            <td style="padding:12px 14px; font-weight:700; color:var(--dark);">${esc(p.name)}</td>
            <td style="padding:12px 14px;"><span class="badge" style="background:#efe0c8; color:#6b4329; font-size:11px;">${esc(p.category)}</span></td>
            <td style="padding:12px 14px; font-weight:700;">${rupiah(price)}</td>
            <td style="padding:12px 14px; font-weight:800; color:var(--danger);">${rupiah(cogs)}</td>
            <td style="padding:12px 14px; font-weight:800; color:var(--success);">${rupiah(margin)} <small style="color:#6d5442;">(${marginPct}%)</small></td>
            <td style="padding:12px 14px;">${prodRecipes.length} bahan racikan</td>
            <td style="padding:12px 14px; text-align:right;">
              <button class="btn btn-outline btn-sm" onclick="openRecipeModal('${esc(p.id)}')" style="border-color:var(--coffee); font-weight:700;">
                <i class="fa-solid fa-utensils"></i> Atur Resep
              </button>
            </td>
          </tr>
        `;
      }).join('');
    }



    function openRecipeModal(productId) {
      activeRecipeProductId = productId;
      const product = products.find(p => String(p.id) === String(productId));
      if (!product) return;

      document.getElementById('recipeModalTitle').innerText = `Atur Resep: ${product.name}`;
      document.getElementById('recipeModalSubtitle').innerText = `Kategori: ${product.category} | Harga Jual: ${rupiah(product.price)}`;
      document.getElementById('recipe-summary-price').innerText = rupiah(product.price);

      // Load existing recipe rows
      const existing = recipes.filter(r => String(r.productId) === String(productId));
      localRecipeItems = existing.map(r => ({
        ingredientId: Number(r.ingredientId),
        quantity: Number(r.quantity)
      }));

      if (localRecipeItems.length === 0) {
        localRecipeItems.push({ ingredientId: 0, quantity: 1 });
      }

      closeRecipeIngDropdown();
      renderRecipeRowsUI();
      updateRecipeLiveHPP();

      document.getElementById('recipeModalOverlay').classList.add('show');
    }

    function closeRecipeModal() {
      closeRecipeIngDropdown();
      document.getElementById('recipeModalOverlay').classList.remove('show');
    }

    // Searchable Ingredient Combobox state
    let activeRecipeDropdownIdx = null;
    let activeRecipeDropdownItems = [];
    let activeRecipeDropdownHighlight = 0;
    let recipeDropdownBlurTimer = null;

    function getRecipeIngDisplayLabel(ing) {
      if (!ing) return '';
      return `${ing.name} (${rupiah(ing.costPerUnit)}/${ing.unit})`;
    }

    function ensureRecipeIngDropdownEl() {
      let dd = document.getElementById('recipeIngDropdown');
      if (!dd) {
        dd = document.createElement('div');
        dd.id = 'recipeIngDropdown';
        dd.className = 'recipe-ing-dropdown';
        document.body.appendChild(dd);

        // Reposition or close on scroll/resize
        const modalBox = document.querySelector('#recipeModalOverlay .modal-box');
        if (modalBox) {
          modalBox.addEventListener('scroll', () => {
            if (activeRecipeDropdownIdx !== null) positionRecipeIngDropdown(activeRecipeDropdownIdx);
          }, { passive: true });
        }
        window.addEventListener('resize', () => {
          if (activeRecipeDropdownIdx !== null) positionRecipeIngDropdown(activeRecipeDropdownIdx);
        });
      }
      return dd;
    }

    function positionRecipeIngDropdown(idx) {
      const inputEl = document.getElementById(`recipe-ing-input-${idx}`);
      const dd = document.getElementById('recipeIngDropdown');
      if (!inputEl || !dd || !dd.classList.contains('show')) return;

      const rect = inputEl.getBoundingClientRect();
      const spaceBelow = window.innerHeight - rect.bottom;
      const maxH = 230;
      const openUpward = spaceBelow < maxH + 16 && rect.top > spaceBelow;

      dd.style.width = `${Math.max(rect.width, 240)}px`;
      dd.style.left = `${Math.min(rect.left, window.innerWidth - Math.max(rect.width, 240) - 10)}px`;

      if (openUpward) {
        dd.style.top = 'auto';
        dd.style.bottom = `${window.innerHeight - rect.top + 4}px`;
      } else {
        dd.style.bottom = 'auto';
        dd.style.top = `${rect.bottom + 4}px`;
      }
    }

    function renderRecipeIngDropdownList(idx, query = '') {
      const dd = ensureRecipeIngDropdownEl();
      const q = String(query || '').trim().toLowerCase();
      const currentId = localRecipeItems[idx]?.ingredientId || 0;

      const filtered = ingredients.filter(ing => {
        if (!q) return true;
        const nameMatch = String(ing.name || '').toLowerCase().includes(q);
        const unitMatch = String(ing.unit || '').toLowerCase().includes(q);
        return nameMatch || unitMatch;
      });

      activeRecipeDropdownItems = filtered;
      if (activeRecipeDropdownHighlight >= filtered.length) {
        activeRecipeDropdownHighlight = 0;
      }

      if (filtered.length === 0) {
        dd.innerHTML = `<div class="recipe-ing-empty"><i class="fa-solid fa-magnifying-glass"></i> Bahan "${esc(query)}" tidak ditemukan</div>`;
      } else {
        dd.innerHTML = filtered.map((ing, optIdx) => {
          const isSelected = Number(ing.id) === Number(currentId);
          const isHighlighted = optIdx === activeRecipeDropdownHighlight;
          return `
            <div
              class="recipe-ing-opt ${isSelected ? 'selected' : ''} ${isHighlighted ? 'highlighted' : ''}"
              data-opt-idx="${optIdx}"
              onmousedown="event.preventDefault(); selectRecipeIng(${idx}, ${ing.id})"
              onmouseenter="setRecipeIngHighlight(${optIdx})"
            >
              <span class="recipe-ing-opt-name">
                ${isSelected ? '<i class="fa-solid fa-check" style="margin-right:5px; font-size:11px; color:var(--success);"></i>' : ''}${esc(ing.name)}
              </span>
              <span class="recipe-ing-opt-meta">${rupiah(ing.costPerUnit)}/${esc(ing.unit)}</span>
            </div>
          `;
        }).join('');
      }

      dd.classList.add('show');
      positionRecipeIngDropdown(idx);
    }

    function openRecipeIngDropdown(idx, inputEl) {
      if (recipeDropdownBlurTimer) {
        clearTimeout(recipeDropdownBlurTimer);
        recipeDropdownBlurTimer = null;
      }
      activeRecipeDropdownIdx = idx;
      activeRecipeDropdownHighlight = 0;
      if (inputEl) {
        // Select existing text so user can immediately type to search
        setTimeout(() => {
          try { inputEl.select(); } catch (e) {}
        }, 0);
      }
      renderRecipeIngDropdownList(idx, '');
    }

    function toggleRecipeIngDropdown(event, idx) {
      event.preventDefault();
      const inputEl = document.getElementById(`recipe-ing-input-${idx}`);
      if (activeRecipeDropdownIdx === idx) {
        closeRecipeIngDropdown();
        if (inputEl) inputEl.blur();
      } else if (inputEl) {
        inputEl.focus();
      }
    }

    function filterRecipeIngDropdown(idx, query) {
      activeRecipeDropdownIdx = idx;
      activeRecipeDropdownHighlight = 0;
      renderRecipeIngDropdownList(idx, query);
    }

    function setRecipeIngHighlight(optIdx) {
      activeRecipeDropdownHighlight = optIdx;
      const dd = document.getElementById('recipeIngDropdown');
      if (!dd) return;
      dd.querySelectorAll('.recipe-ing-opt').forEach((el, i) => {
        el.classList.toggle('highlighted', i === optIdx);
      });
    }

    function handleRecipeIngKeydown(event, idx) {
      const dd = document.getElementById('recipeIngDropdown');
      const isOpen = dd && dd.classList.contains('show') && activeRecipeDropdownIdx === idx;

      if (event.key === 'ArrowDown') {
        event.preventDefault();
        if (!isOpen) {
          renderRecipeIngDropdownList(idx, event.target.value);
          return;
        }
        if (activeRecipeDropdownItems.length > 0) {
          activeRecipeDropdownHighlight = (activeRecipeDropdownHighlight + 1) % activeRecipeDropdownItems.length;
          setRecipeIngHighlight(activeRecipeDropdownHighlight);
          const activeEl = dd.querySelector(`.recipe-ing-opt[data-opt-idx="${activeRecipeDropdownHighlight}"]`);
          if (activeEl) activeEl.scrollIntoView({ block: 'nearest' });
        }
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        if (isOpen && activeRecipeDropdownItems.length > 0) {
          activeRecipeDropdownHighlight = (activeRecipeDropdownHighlight - 1 + activeRecipeDropdownItems.length) % activeRecipeDropdownItems.length;
          setRecipeIngHighlight(activeRecipeDropdownHighlight);
          const activeEl = dd.querySelector(`.recipe-ing-opt[data-opt-idx="${activeRecipeDropdownHighlight}"]`);
          if (activeEl) activeEl.scrollIntoView({ block: 'nearest' });
        }
      } else if (event.key === 'Enter') {
        event.preventDefault();
        if (isOpen && activeRecipeDropdownItems[activeRecipeDropdownHighlight]) {
          selectRecipeIng(idx, activeRecipeDropdownItems[activeRecipeDropdownHighlight].id);
        }
      } else if (event.key === 'Escape') {
        event.preventDefault();
        restoreRecipeIngInputLabel(idx);
        closeRecipeIngDropdown();
        event.target.blur();
      }
    }

    function selectRecipeIng(idx, newIngId) {
      if (recipeDropdownBlurTimer) {
        clearTimeout(recipeDropdownBlurTimer);
        recipeDropdownBlurTimer = null;
      }
      if (!localRecipeItems[idx]) return;
      localRecipeItems[idx].ingredientId = Number(newIngId);
      closeRecipeIngDropdown();
      renderRecipeRowsUI();
      updateRecipeLiveHPP();

      // Move focus to quantity input for faster data entry
      const qtyInput = document.getElementById(`recipe-qty-input-${idx}`);
      if (qtyInput) {
        qtyInput.focus();
        qtyInput.select();
      }
    }

    function restoreRecipeIngInputLabel(idx) {
      const inputEl = document.getElementById(`recipe-ing-input-${idx}`);
      if (!inputEl || !localRecipeItems[idx]) return;
      const currentIng = ingredients.find(i => Number(i.id) === Number(localRecipeItems[idx].ingredientId));
      inputEl.value = getRecipeIngDisplayLabel(currentIng);
    }

    function scheduleCloseRecipeIngDropdown(idx) {
      recipeDropdownBlurTimer = setTimeout(() => {
        restoreRecipeIngInputLabel(idx);
        closeRecipeIngDropdown();
      }, 150);
    }

    function closeRecipeIngDropdown() {
      activeRecipeDropdownIdx = null;
      activeRecipeDropdownItems = [];
      activeRecipeDropdownHighlight = 0;
      const dd = document.getElementById('recipeIngDropdown');
      if (dd) dd.classList.remove('show');
    }

    function renderRecipeRowsUI() {
      const container = document.getElementById('recipeItemsContainer');
      if (!container) return;

      container.innerHTML = localRecipeItems.map((item, idx) => {
        const currentIng = ingredients.find(i => Number(i.id) === Number(item.ingredientId));
        const unitCost = Number(currentIng?.costPerUnit || 0);
        const subtotal = unitCost * Number(item.quantity || 0);
        const displayLabel = getRecipeIngDisplayLabel(currentIng);

        return `
          <div class="recipe-item-row" data-idx="${idx}">
            <div class="recipe-ing-search-wrap">
              <i class="fa-solid fa-magnifying-glass recipe-ing-search-icon"></i>
              <input
                type="text"
                id="recipe-ing-input-${idx}"
                class="form-control recipe-ing-input"
                value="${esc(displayLabel)}"
                placeholder="Ketik untuk cari bahan..."
                autocomplete="off"
                onfocus="openRecipeIngDropdown(${idx}, this)"
                oninput="filterRecipeIngDropdown(${idx}, this.value)"
                onkeydown="handleRecipeIngKeydown(event, ${idx})"
                onblur="scheduleCloseRecipeIngDropdown(${idx})"
              >
              <button type="button" class="recipe-ing-chevron" tabindex="-1" onmousedown="toggleRecipeIngDropdown(event, ${idx})" title="Pilih bahan">
                <i class="fa-solid fa-chevron-down"></i>
              </button>
            </div>
            <div class="recipe-qty-wrap">
              <input
                type="number"
                id="recipe-qty-input-${idx}"
                step="0.01"
                min="0.01"
                class="form-control"
                style="padding:8px;"
                value="${item.quantity}"
                placeholder="Takaran"
                oninput="onRecipeItemQtyChange(${idx}, this.value)"
              >
              <span id="recipe-row-unit-${idx}" style="font-size:12px; color:#795d48; font-weight:700; min-width:24px;">${esc(currentIng?.unit || '')}</span>
            </div>
            <div id="recipe-row-sub-${idx}" style="text-align:right; font-weight:700; color:var(--coffee); font-size:13px; white-space:nowrap;">
              ${rupiah(subtotal)}
            </div>
            <button type="button" class="btn btn-danger btn-sm" style="padding:6px 10px;" onclick="removeRecipeRow(${idx})" title="Hapus bahan">
              <i class="fa-solid fa-trash"></i>
            </button>
          </div>
        `;
      }).join('');
    }

    function addRecipeRow() {
      localRecipeItems.push({ ingredientId: 0, quantity: 1 });
      const newIdx = localRecipeItems.length - 1;
      renderRecipeRowsUI();
      updateRecipeLiveHPP();

      // Auto-focus the newly added searchable ingredient field
      const newInput = document.getElementById(`recipe-ing-input-${newIdx}`);
      if (newInput) {
        newInput.focus();
      }
    }

    function removeRecipeRow(idx) {
      closeRecipeIngDropdown();
      localRecipeItems.splice(idx, 1);
      renderRecipeRowsUI();
      updateRecipeLiveHPP();
    }

    function onRecipeItemIngChange(idx, newIngId) {
      localRecipeItems[idx].ingredientId = Number(newIngId);
      renderRecipeRowsUI();
      updateRecipeLiveHPP();
    }

    function onRecipeItemQtyChange(idx, newQty) {
      localRecipeItems[idx].quantity = Number(newQty || 0);
      const currentIng = ingredients.find(i => Number(i.id) === Number(localRecipeItems[idx].ingredientId));
      const subtotal = Number(currentIng?.costPerUnit || 0) * Number(localRecipeItems[idx].quantity || 0);
      const subEl = document.getElementById(`recipe-row-sub-${idx}`);
      if (subEl) subEl.innerText = rupiah(subtotal);
      updateRecipeLiveHPP();
    }

    function updateRecipeLiveHPP() {
      const product = products.find(p => String(p.id) === String(activeRecipeProductId));
      const price = Number(product?.price || 0);

      let totalCogs = 0;
      localRecipeItems.forEach(item => {
        const ing = ingredients.find(i => i.id === item.ingredientId);
        if (ing) {
          totalCogs += Number(ing.costPerUnit || 0) * Number(item.quantity || 0);
        }
      });

      const margin = price - totalCogs;
      const marginPct = price > 0 ? Math.round((margin / price) * 100) : 0;

      document.getElementById('recipe-summary-cogs').innerText = rupiah(totalCogs);
      document.getElementById('recipe-summary-margin').innerText = `${rupiah(margin)} (${marginPct}%)`;
    }

    async function submitRecipeForm() {
      const btn = document.getElementById('saveRecipeBtn');
      btn.disabled = true;
      btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Menyimpan...';

      try {
        const payload = {
          productId: activeRecipeProductId,
          items: localRecipeItems.filter(i => i.ingredientId > 0 && i.quantity > 0)
        };
        await apiPost('saverecipe', payload);
        showToast('Resep menu berhasil disimpan dan HPP otomatis diperbarui!');
        closeRecipeModal();
        await reloadData();
      } catch (err) {
        console.error(err);
        showToast(err.message || 'Gagal menyimpan resep', true);
      } finally {
        btn.disabled = false;
        btn.innerHTML = '<i class="fa-solid fa-save"></i> Simpan Resep & Update HPP';
      }
    }