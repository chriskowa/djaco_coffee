<?php
/**
 * DjaCo Coffee - Main API Handler
 * High-performance lightweight REST API with MySQL backend
 */

require_once __DIR__ . '/config.php';

$pdo = getDbConnection();

// Ensure debt tables exist
function ensureDebtTablesExist($pdo) {
    static $checked = false;
    if ($checked) return;
    $checked = true;
    try {
        $pdo->exec("
            CREATE TABLE IF NOT EXISTS `debts` (
              `id` int(11) NOT NULL AUTO_INCREMENT,
              `debt_no` varchar(50) NOT NULL UNIQUE,
              `creditor_name` varchar(150) NOT NULL,
              `loan_amount` decimal(14,2) NOT NULL DEFAULT 0.00,
              `loan_date` date NOT NULL,
              `due_date` date DEFAULT NULL,
              `tenor_months` int(11) DEFAULT 0,
              `interest_rate` decimal(6,2) NOT NULL DEFAULT 0.00,
              `notes` text DEFAULT NULL,
              `status` varchar(30) NOT NULL DEFAULT 'Active',
              `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
              `updated_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
              PRIMARY KEY (`id`),
              KEY `idx_status` (`status`),
              KEY `idx_loan_date` (`loan_date`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

            CREATE TABLE IF NOT EXISTS `debt_payments` (
              `id` int(11) NOT NULL AUTO_INCREMENT,
              `debt_id` int(11) NOT NULL,
              `payment_no` varchar(50) NOT NULL UNIQUE,
              `payment_date` date NOT NULL,
              `amount` decimal(14,2) NOT NULL DEFAULT 0.00,
              `payment_method` varchar(50) NOT NULL DEFAULT 'Transfer Bank',
              `notes` text DEFAULT NULL,
              `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
              PRIMARY KEY (`id`),
              KEY `idx_debt_id` (`debt_id`),
              KEY `idx_payment_date` (`payment_date`),
              CONSTRAINT `fk_debt_payments_debt` FOREIGN KEY (`debt_id`) REFERENCES `debts` (`id`) ON DELETE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

            CREATE TABLE IF NOT EXISTS `cash_adjustments` (
              `id` int(11) NOT NULL AUTO_INCREMENT,
              `adjustment_date` date NOT NULL,
              `account_type` varchar(50) NOT NULL,
              `adjustment_type` varchar(50) NOT NULL DEFAULT 'Kalibrasi Saldo',
              `amount` decimal(14,2) NOT NULL DEFAULT 0.00,
              `notes` text DEFAULT NULL,
              `created_by` varchar(100) DEFAULT NULL,
              `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
              PRIMARY KEY (`id`),
              KEY `idx_adj_date` (`adjustment_date`),
              KEY `idx_account_type` (`account_type`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
        ");

        // Auto-migrate payment_source column in expenses
        try {
            $pdo->exec("ALTER TABLE expenses ADD COLUMN payment_source VARCHAR(50) NOT NULL DEFAULT 'Kas Tunai (Laci)' AFTER amount");
        } catch (Exception $e) {}

        // Auto-migrate deposit_account column in debts
        try {
            $pdo->exec("ALTER TABLE debts ADD COLUMN deposit_account VARCHAR(50) NOT NULL DEFAULT 'Transfer Bank' AFTER loan_amount");
        } catch (Exception $e) {}
    } catch (Exception $e) {}
}
ensureDebtTablesExist($pdo);

// Read input method & parameters
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$action = $_GET['action'] ?? '';

// Support JSON POST body or form-data
$input = [];
if ($method === 'POST') {
    $rawInput = file_get_contents('php://input');
    if (!empty($rawInput)) {
        $decoded = json_decode($rawInput, true);
        if (is_array($decoded)) {
            $input = $decoded;
        }
    }
    if (empty($input)) {
        $input = $_POST;
    }
    if (empty($action) && isset($input['action'])) {
        $action = $input['action'];
    }
}

$action = strtolower(trim($action));

// -------------------------------------------------------------
// Routing Actions
// -------------------------------------------------------------

switch ($action) {

    // ---------------------------------------------------------
    // 0. AUTHENTICATION (Login, Logout, Check Auth)
    // ---------------------------------------------------------
    case 'login':
        if ($method !== 'POST') jsonError('Method POST required', 405);
        $username = trim($input['username'] ?? '');
        $password = (string)($input['password'] ?? '');

        if (empty($username) || empty($password)) {
            jsonError('Username dan password wajib diisi');
        }

        $stmt = $pdo->prepare("SELECT * FROM users WHERE username = :username LIMIT 1");
        $stmt->execute([':username' => $username]);
        $user = $stmt->fetch();

        if (!$user || !password_verify($password, $user['password'])) {
            // Delay untuk mencegah brute force attack
            usleep(300000); // 300ms
            jsonError('Username atau password salah', 401);
        }

        // Generate token kriptografi yang aman
        $token = bin2hex(random_bytes(32));
        $updateToken = $pdo->prepare("
            UPDATE users 
            SET token = :token, token_expired_at = DATE_ADD(NOW(), INTERVAL 7 DAY) 
            WHERE id = :id
        ");
        $updateToken->execute([
            ':token' => $token,
            ':id'    => $user['id']
        ]);

        jsonSuccess([
            'message' => 'Login berhasil',
            'token'   => $token,
            'user'    => [
                'id'       => (int)$user['id'],
                'username' => $user['username'],
                'name'     => $user['name'],
                'role'     => $user['role']
            ]
        ]);
        break;

    case 'logout':
        $token = getBearerToken();
        if (!empty($token)) {
            $stmt = $pdo->prepare("UPDATE users SET token = NULL, token_expired_at = NULL WHERE token = :token");
            $stmt->execute([':token' => $token]);
        }
        jsonSuccess(['message' => 'Logout berhasil']);
        break;

    case 'checkauth':
        $currentUser = requireAuth($pdo);
        jsonSuccess([
            'authenticated' => true,
            'user'          => [
                'id'       => (int)$currentUser['id'],
                'username' => $currentUser['username'],
                'name'     => $currentUser['name'],
                'role'     => $currentUser['role']
            ]
        ]);
        break;

    // ---------------------------------------------------------
    // 1. GET ALL DATA (Products + Options + Announcements + Best Sellers)
    // ---------------------------------------------------------
    case 'all':
        $productsStmt = $pdo->query("
            SELECT 
                p.id, p.name, p.category, 
                CAST(p.price AS DECIMAL(10,2)) as price, 
                CAST(p.cogs AS DECIMAL(10,2)) as cogs, 
                p.stock, p.status, p.image, p.description, 
                p.featured, p.has_variant as hasVariant,
                COALESCE(sales.total_sold, 0) as totalSold
            FROM products p
            LEFT JOIN (
                SELECT 
                    COALESCE(p2.id, oi.product_id) as matched_id,
                    SUM(oi.qty) as total_sold
                FROM order_items oi
                JOIN orders o ON oi.order_id = o.id
                LEFT JOIN products p2 ON oi.product_id = p2.id OR LOWER(TRIM(oi.product_name)) = LOWER(TRIM(p2.name))
                WHERE o.status != 'Cancelled'
                GROUP BY COALESCE(p2.id, oi.product_id)
            ) sales ON p.id = sales.matched_id
            WHERE p.status != 'Inactive'
            ORDER BY category ASC, name ASC
        ");
        $rawProducts = $productsStmt->fetchAll();
        $products = array_map(function($p) {
            return [
                'id'          => (string)$p['id'],
                'name'        => (string)$p['name'],
                'category'    => (string)$p['category'],
                'price'       => (float)$p['price'],
                'cogs'        => (float)$p['cogs'],
                'stock'       => (int)$p['stock'],
                'status'      => (string)$p['status'],
                'image'       => (string)$p['image'],
                'description' => (string)($p['description'] ?? ''),
                'featured'    => (bool)$p['featured'],
                'hasVariant'  => (bool)$p['hasVariant'],
                'totalSold'   => (int)$p['totalSold']
            ];
        }, $rawProducts);

        // Best Sellers calculation
        $bestSellers = array_values(array_filter($products, function($p) {
            return $p['stock'] > 0 && ($p['totalSold'] > 0 || $p['featured']);
        }));
        usort($bestSellers, function($a, $b) {
            if ($b['totalSold'] !== $a['totalSold']) {
                return $b['totalSold'] - $a['totalSold'];
            }
            return ($b['featured'] ? 1 : 0) - ($a['featured'] ? 1 : 0);
        });
        $bestSellers = array_slice($bestSellers, 0, 10);

        $optionsStmt = $pdo->query("
            SELECT 
                product_id as productId, 
                group_name as `group`, 
                option_name as `option`, 
                CAST(price_add AS DECIMAL(10,2)) as priceAdd, 
                is_default as `default`, 
                is_required as `required`, 
                sort_order as `sort`, 
                status 
            FROM product_options 
            WHERE status != 'Inactive'
            ORDER BY sort_order ASC, id ASC
        ");
        $rawOptions = $optionsStmt->fetchAll();
        $options = array_map(function($o) {
            return [
                'productId' => (string)$o['productId'],
                'group'     => (string)$o['group'],
                'option'    => (string)$o['option'],
                'priceAdd'  => (float)$o['priceAdd'],
                'default'   => (bool)$o['default'],
                'required'  => (bool)$o['required'],
                'sort'      => (int)$o['sort'],
                'status'    => (string)$o['status']
            ];
        }, $rawOptions);

        $announcementsStmt = $pdo->query("
            SELECT 
                title, message, 
                button_text as buttonText, 
                link, status, sort_order as `sort` 
            FROM announcements 
            WHERE status != 'Inactive'
            ORDER BY sort_order ASC, id ASC
        ");
        $announcements = $announcementsStmt->fetchAll();

        jsonSuccess([
            'products'      => $products,
            'bestSellers'   => $bestSellers,
            'options'       => $options,
            'announcements' => $announcements
        ]);
        break;

    // ---------------------------------------------------------
    // 2. GET ANNOUNCEMENTS ONLY
    // ---------------------------------------------------------
    case 'announcements':
        $stmt = $pdo->query("
            SELECT title, message, button_text as buttonText, link, status, sort_order as `sort` 
            FROM announcements 
            WHERE status != 'Inactive' 
            ORDER BY sort_order ASC, id ASC
        ");
        jsonSuccess(['announcements' => $stmt->fetchAll()]);
        break;

    // ---------------------------------------------------------
    // 3. ADMIN DATA (Products, Options, Orders, Reports)
    // ---------------------------------------------------------
    case 'admindata':
        $currentUser = requireAuth($pdo);
        $limit = isset($_GET['limit']) ? max(1, min(200, (int)$_GET['limit'])) : 50;

        // Products
        $productsStmt = $pdo->query("
            SELECT 
                p.*,
                COALESCE(sales.total_sold, 0) as totalSold
            FROM products p
            LEFT JOIN (
                SELECT 
                    COALESCE(p2.id, oi.product_id) as matched_id,
                    SUM(oi.qty) as total_sold
                FROM order_items oi
                JOIN orders o ON oi.order_id = o.id
                LEFT JOIN products p2 ON oi.product_id = p2.id OR LOWER(TRIM(oi.product_name)) = LOWER(TRIM(p2.name))
                WHERE o.status != 'Cancelled'
                GROUP BY COALESCE(p2.id, oi.product_id)
            ) sales ON p.id = sales.matched_id
            ORDER BY id ASC
        ");
        $rawProducts = $productsStmt->fetchAll();
        $products = array_map(function($p) {
            return [
                'id'          => (string)$p['id'],
                'name'        => (string)$p['name'],
                'category'    => (string)$p['category'],
                'price'       => (float)$p['price'],
                'cogs'        => (float)$p['cogs'],
                'stock'       => (int)$p['stock'],
                'status'      => (string)$p['status'],
                'image'       => (string)$p['image'],
                'description' => (string)($p['description'] ?? ''),
                'featured'    => (bool)$p['featured'],
                'hasVariant'  => (bool)$p['has_variant'],
                'totalSold'   => (int)$p['totalSold']
            ];
        }, $rawProducts);

        // Options
        $optionsStmt = $pdo->query("
            SELECT 
                product_id as productId, 
                group_name as `group`, 
                option_name as `option`, 
                CAST(price_add AS DECIMAL(10,2)) as priceAdd, 
                is_default as `default`, 
                is_required as `required`, 
                sort_order as `sort`, 
                status 
            FROM product_options 
            ORDER BY sort_order ASC, id ASC
        ");
        $rawOptions = $optionsStmt->fetchAll();
        $options = array_map(function($o) {
            return [
                'productId' => (string)$o['productId'],
                'group'     => (string)$o['group'],
                'option'    => (string)$o['option'],
                'priceAdd'  => (float)$o['priceAdd'],
                'default'   => (bool)$o['default'],
                'required'  => (bool)$o['required'],
                'sort'      => (int)$o['sort'],
                'status'    => (string)$o['status']
            ];
        }, $rawOptions);

        // Orders with items
        $ordersStmt = $pdo->prepare("SELECT * FROM orders ORDER BY created_at DESC LIMIT :limit");
        $ordersStmt->bindValue(':limit', $limit, PDO::PARAM_INT);
        $ordersStmt->execute();
        $rawOrders = $ordersStmt->fetchAll();

        $orderIds = array_column($rawOrders, 'id');
        $itemsByOrderId = [];
        if (!empty($orderIds)) {
            $inClause = implode(',', array_map('intval', $orderIds));
            $itemsStmt = $pdo->query("SELECT * FROM order_items WHERE order_id IN ($inClause)");
            while ($item = $itemsStmt->fetch()) {
                $pName = (string)$item['product_name'];
                $sub = (float)$item['subtotal'];
                $uPrice = (float)$item['unit_price'];

                if (($pName === 'Menu' || $sub <= 0) && !empty($item['product_id'])) {
                    $pFallbackStmt = $pdo->prepare("SELECT name, price, category FROM products WHERE id = ?");
                    $pFallbackStmt->execute([$item['product_id']]);
                    if ($pFallback = $pFallbackStmt->fetch()) {
                        if ($pName === 'Menu') $pName = (string)$pFallback['name'];
                        if ($uPrice <= 0) $uPrice = (float)$pFallback['price'];
                        if ($sub <= 0) $sub = $uPrice * (int)$item['qty'];
                    }
                }

                $itemsByOrderId[$item['order_id']][] = [
                    'productId'   => $item['product_id'],
                    'name'        => $pName,
                    'category'    => $item['category'],
                    'basePrice'   => (float)$item['base_price'],
                    'unitPrice'   => $uPrice,
                    'qty'         => (int)$item['qty'],
                    'optionsText' => $item['options_text'],
                    'itemNote'    => $item['item_note'],
                    'subtotal'    => $sub
                ];
            }
        }

        $orders = array_map(function($o) use ($itemsByOrderId) {
            return [
                'id'            => (int)$o['id'],
                'invoiceNo'     => (string)$o['invoice_no'],
                'transactionId' => (string)($o['transaction_id'] ?? ''),
                'customerName'  => (string)($o['customer_name'] ?? '-'),
                'customerPhone' => (string)($o['customer_phone'] ?? '-'),
                'paymentMethod' => (string)($o['payment_method'] ?? 'QRIS'),
                'status'        => (string)$o['status'],
                'notes'         => (string)($o['notes'] ?? ''),
                'discount'      => (float)$o['discount'],
                'adminFee'      => (float)$o['admin_fee'],
                'packagingCost' => (float)$o['packaging_cost'],
                'otherExpense'  => (float)$o['other_expense'],
                'total'         => (float)$o['total'],
                'netSales'      => (float)$o['total'],
                'items'         => $itemsByOrderId[$o['id']] ?? [],
                'date'          => (string)$o['created_at'],
                'createdAt'     => (string)$o['created_at']
            ];
        }, $rawOrders);

        // Ingredients
        $ingStmt = $pdo->query("
            SELECT 
                id, code, name, unit, 
                CAST(cost_per_unit AS DECIMAL(12,2)) as cost_per_unit, 
                CAST(current_stock AS DECIMAL(12,2)) as current_stock, 
                CAST(min_stock AS DECIMAL(12,2)) as min_stock 
            FROM ingredients 
            ORDER BY name ASC
        ");
        $rawIngredients = $ingStmt->fetchAll();
        $ingredients = array_map(function($i) {
            return [
                'id'          => (int)$i['id'],
                'code'        => (string)$i['code'],
                'name'        => (string)$i['name'],
                'unit'        => (string)$i['unit'],
                'costPerUnit' => (float)$i['cost_per_unit'],
                'stock'       => (float)$i['current_stock'],
                'minStock'    => (float)$i['min_stock']
            ];
        }, $rawIngredients);

        // Expenses
        $expStmt = $pdo->query("
            SELECT 
                id, expense_no as expenseNo, category, title, 
                CAST(amount AS DECIMAL(12,2)) as amount, payment_source as paymentSource, notes, 
                expense_date as expenseDate, created_at as createdAt 
            FROM expenses 
            ORDER BY expense_date DESC, id DESC 
            LIMIT 500
        ");
        $rawExpenses = $expStmt->fetchAll();
        $expenses = array_map(function($e) {
            return [
                'id'            => (int)$e['id'],
                'expenseNo'     => (string)$e['expenseNo'],
                'category'      => (string)$e['category'],
                'title'         => (string)$e['title'],
                'amount'        => (float)$e['amount'],
                'paymentSource' => (string)($e['paymentSource'] ?? 'Kas Tunai (Laci)'),
                'notes'         => (string)($e['notes'] ?? ''),
                'expenseDate'   => (string)$e['expenseDate'],
                'createdAt'     => (string)$e['createdAt']
            ];
        }, $rawExpenses);

        // Product Recipes
        $recStmt = $pdo->query("
            SELECT 
                pr.id, pr.product_id as productId, pr.ingredient_id as ingredientId, 
                i.name as ingredientName, i.unit, 
                CAST(i.cost_per_unit AS DECIMAL(12,2)) as costPerUnit, 
                CAST(pr.quantity AS DECIMAL(10,2)) as quantity, 
                CAST(pr.quantity * i.cost_per_unit AS DECIMAL(12,2)) as subtotalCost 
            FROM product_recipes pr 
            JOIN ingredients i ON pr.ingredient_id = i.id 
            ORDER BY pr.product_id, i.name
        ");
        $recipes = $recStmt->fetchAll();

        // Reports / Summary stats
        $statsStmt = $pdo->query("
            SELECT 
                COALESCE(SUM(CASE WHEN DATE(created_at) = CURDATE() AND status != 'Cancelled' THEN total ELSE 0 END), 0) as todaySales,
                COUNT(CASE WHEN DATE(created_at) = CURDATE() THEN 1 END) as todayOrders,
                COUNT(CASE WHEN status = 'Pending' THEN 1 END) as pendingOrders,
                COALESCE(SUM(CASE WHEN YEAR(created_at) = YEAR(CURDATE()) AND MONTH(created_at) = MONTH(CURDATE()) AND status != 'Cancelled' THEN total ELSE 0 END), 0) as monthSales
            FROM orders
        ");
        $stats = $statsStmt->fetch();

        // Month expenses
        $monthExp = (float)$pdo->query("
            SELECT COALESCE(SUM(amount), 0) 
            FROM expenses 
            WHERE YEAR(expense_date) = YEAR(CURDATE()) AND MONTH(expense_date) = MONTH(CURDATE())
        ")->fetchColumn();

        // Month estimated COGS of sold items
        $monthCogs = (float)$pdo->query("
            SELECT COALESCE(SUM(oi.qty * COALESCE(p.cogs, 0)), 0)
            FROM order_items oi
            JOIN orders o ON oi.order_id = o.id
            LEFT JOIN products p ON oi.product_id = p.id
            WHERE YEAR(o.created_at) = YEAR(CURDATE()) AND MONTH(o.created_at) = MONTH(CURDATE()) AND o.status != 'Cancelled'
        ")->fetchColumn();

        $activeProdCount = (int)$pdo->query("SELECT COUNT(*) FROM products WHERE status = 'Active'")->fetchColumn();
        $totalIngCount   = (int)$pdo->query("SELECT COUNT(*) FROM ingredients")->fetchColumn();
        $lowStockCount   = (int)$pdo->query("SELECT COUNT(*) FROM ingredients WHERE current_stock <= min_stock")->fetchColumn();

        $mSales = (float)$stats['monthSales'];
        $mGross = $mSales - $monthCogs;
        $mNet = $mGross - $monthExp;

        // Debts and repayments
        $debtsStmt = $pdo->query("
            SELECT 
                d.id, d.debt_no, d.creditor_name, 
                CAST(d.loan_amount AS DECIMAL(14,2)) as loan_amount, 
                d.deposit_account as depositAccount,
                d.loan_date, d.due_date, d.tenor_months, 
                CAST(d.interest_rate AS DECIMAL(6,2)) as interest_rate, 
                d.notes, d.status, d.created_at,
                COALESCE(SUM(dp.amount), 0) as total_paid,
                MAX(dp.payment_date) as last_payment_date,
                COUNT(dp.id) as payment_count
            FROM debts d
            LEFT JOIN debt_payments dp ON d.id = dp.debt_id
            GROUP BY d.id
            ORDER BY d.loan_date DESC, d.id DESC
        ");
        $rawDebts = $debtsStmt->fetchAll();

        $debtIds = array_column($rawDebts, 'id');
        $paymentsByDebtId = [];
        if (!empty($debtIds)) {
            $inDebts = implode(',', array_map('intval', $debtIds));
            $dpStmt = $pdo->query("
                SELECT id, debt_id, payment_no, payment_date, 
                       CAST(amount AS DECIMAL(14,2)) as amount, 
                       payment_method, notes, created_at
                FROM debt_payments 
                WHERE debt_id IN ($inDebts)
                ORDER BY payment_date DESC, id DESC
            ");
            while ($p = $dpStmt->fetch()) {
                $paymentsByDebtId[$p['debt_id']][] = [
                    'id'            => (int)$p['id'],
                    'debtId'        => (int)$p['debt_id'],
                    'paymentNo'     => (string)$p['payment_no'],
                    'paymentDate'   => (string)$p['payment_date'],
                    'amount'        => (float)$p['amount'],
                    'paymentMethod' => (string)$p['payment_method'],
                    'notes'         => (string)($p['notes'] ?? ''),
                    'createdAt'     => (string)$p['created_at']
                ];
            }
        }

        $totalLoanSum = 0;
        $totalPaidSum = 0;
        $activeDebtCount = 0;
        $paidDebtCount = 0;

        $debts = array_map(function($d) use (&$totalLoanSum, &$totalPaidSum, &$activeDebtCount, &$paidDebtCount, $paymentsByDebtId) {
            $loanAmt = (float)$d['loan_amount'];
            $paidAmt = (float)$d['total_paid'];
            $remaining = max(0, $loanAmt - $paidAmt);
            $totalLoanSum += $loanAmt;
            $totalPaidSum += $paidAmt;
            if (strtolower($d['status']) === 'paid off' || ($loanAmt > 0 && $remaining <= 0)) {
                $paidDebtCount++;
            } else {
                $activeDebtCount++;
            }

            return [
                'id'              => (int)$d['id'],
                'debtNo'          => (string)$d['debt_no'],
                'creditorName'    => (string)$d['creditor_name'],
                'loanAmount'      => $loanAmt,
                'depositAccount'  => (string)($d['depositAccount'] ?? 'Transfer Bank'),
                'loanDate'        => (string)$d['loan_date'],
                'dueDate'         => (string)($d['due_date'] ?? ''),
                'tenorMonths'     => (int)$d['tenor_months'],
                'interestRate'    => (float)$d['interest_rate'],
                'notes'           => (string)($d['notes'] ?? ''),
                'status'          => (string)$d['status'],
                'totalPaid'       => $paidAmt,
                'remainingBalance'=> $remaining,
                'progressPct'     => $loanAmt > 0 ? round(($paidAmt / $loanAmt) * 100, 1) : 0,
                'lastPaymentDate' => (string)($d['last_payment_date'] ?? ''),
                'paymentCount'    => (int)$d['payment_count'],
                'payments'        => $paymentsByDebtId[$d['id']] ?? [],
                'createdAt'       => (string)$d['created_at']
            ];
        }, $rawDebts);

        $debtSummary = [
            'totalLoan'        => $totalLoanSum,
            'totalPaid'        => $totalPaidSum,
            'remainingBalance' => max(0, $totalLoanSum - $totalPaidSum),
            'progressPct'      => $totalLoanSum > 0 ? round(($totalPaidSum / $totalLoanSum) * 100, 1) : 0,
            'activeCount'      => $activeDebtCount,
            'paidCount'        => $paidDebtCount
        ];

        // -------------------------------------------------------------
        // CASH & BANK SUMMARY (KAS LACI vs REKENING BANK)
        // -------------------------------------------------------------
        $salesByMethodStmt = $pdo->query("
            SELECT 
                COALESCE(SUM(CASE WHEN payment_method = 'Tunai' THEN total ELSE 0 END), 0) as cashSales,
                COALESCE(SUM(CASE WHEN payment_method = 'QRIS' THEN total ELSE 0 END), 0) as qrisSales
            FROM orders
            WHERE status != 'Cancelled'
        ");
        $salesByMethod = $salesByMethodStmt->fetch();
        $allCashSales = (float)$salesByMethod['cashSales'];
        $allQrisSales = (float)$salesByMethod['qrisSales'];

        $expBySourceStmt = $pdo->query("
            SELECT 
                COALESCE(SUM(CASE WHEN category IN ('Setor Kas ke Bank', 'Transfer Kas ke Bank') THEN amount ELSE 0 END), 0) as cashToBank,
                COALESCE(SUM(CASE WHEN payment_source = 'Kas Tunai (Laci)' AND category NOT IN ('Setor Kas ke Bank', 'Transfer Kas ke Bank') THEN amount ELSE 0 END), 0) as cashExpense,
                COALESCE(SUM(CASE WHEN payment_source = 'Transfer Bank' AND category NOT IN ('Setor Kas ke Bank', 'Transfer Kas ke Bank') THEN amount ELSE 0 END), 0) as bankExpense
            FROM expenses
        ");
        $expBySource = $expBySourceStmt->fetch();
        $allCashToBank = (float)$expBySource['cashToBank'];
        $allCashExpense = (float)$expBySource['cashExpense'];
        $allBankExpense = (float)$expBySource['bankExpense'];

        $debtByAccStmt = $pdo->query("
            SELECT 
                COALESCE(SUM(CASE WHEN deposit_account = 'Kas Tunai (Laci)' THEN loan_amount ELSE 0 END), 0) as cashLoan,
                COALESCE(SUM(CASE WHEN deposit_account != 'Kas Tunai (Laci)' OR deposit_account IS NULL THEN loan_amount ELSE 0 END), 0) as bankLoan
            FROM debts
        ");
        $debtByAcc = $debtByAccStmt->fetch();
        $allCashLoan = (float)$debtByAcc['cashLoan'];
        $allBankLoan = (float)$debtByAcc['bankLoan'];

        $debtPayByMethodStmt = $pdo->query("
            SELECT 
                COALESCE(SUM(CASE WHEN payment_method IN ('Kas Kafe / Tunai', 'Kas Tunai') THEN amount ELSE 0 END), 0) as cashDebtPaid,
                COALESCE(SUM(CASE WHEN payment_method NOT IN ('Kas Kafe / Tunai', 'Kas Tunai') THEN amount ELSE 0 END), 0) as bankDebtPaid
            FROM debt_payments
        ");
        $debtPayByMethod = $debtPayByMethodStmt->fetch();
        $allCashDebtPaid = (float)$debtPayByMethod['cashDebtPaid'];
        $allBankDebtPaid = (float)$debtPayByMethod['bankDebtPaid'];

        // Cash adjustments (Kalibrasi Saldo Awal / Baseline Kas Toko & Bank)
        $adjStmt = $pdo->query("
            SELECT 
                COALESCE(SUM(CASE WHEN account_type = 'Kas Tunai (Laci)' THEN amount ELSE 0 END), 0) as cashAdj,
                COALESCE(SUM(CASE WHEN account_type = 'Transfer Bank' THEN amount ELSE 0 END), 0) as bankAdj
            FROM cash_adjustments
        ");
        $adjRow = $adjStmt->fetch();
        $allCashAdj = (float)($adjRow['cashAdj'] ?? 0);
        $allBankAdj = (float)($adjRow['bankAdj'] ?? 0);

        $adjListStmt = $pdo->query("
            SELECT id, adjustment_date as adjustmentDate, account_type as accountType, 
                   adjustment_type as adjustmentType, CAST(amount AS DECIMAL(14,2)) as amount, 
                   notes, created_by as createdBy, created_at as createdAt
            FROM cash_adjustments
            ORDER BY adjustment_date DESC, id DESC
            LIMIT 25
        ");
        $recentAdjustments = $adjListStmt->fetchAll();

        $drawerCashBalance = ($allCashSales + $allCashLoan + $allCashAdj) - ($allCashExpense + $allCashDebtPaid + $allCashToBank);
        $bankBalance = ($allQrisSales + $allBankLoan + $allCashToBank + $allBankAdj) - ($allBankExpense + $allBankDebtPaid);
        $totalLiquidCash = $drawerCashBalance + $bankBalance;

        $cashSummary = [
            'drawerCashBalance' => $drawerCashBalance,
            'bankBalance'       => $bankBalance,
            'totalLiquidCash'   => $totalLiquidCash,
            'cashSales'         => $allCashSales,
            'qrisSales'         => $allQrisSales,
            'cashLoan'          => $allCashLoan,
            'bankLoan'          => $allBankLoan,
            'cashExpense'       => $allCashExpense,
            'bankExpense'       => $allBankExpense,
            'cashToBank'        => $allCashToBank,
            'cashDebtPaid'      => $allCashDebtPaid,
            'bankDebtPaid'      => $allBankDebtPaid,
            'cashAdjustments'   => $allCashAdj,
            'bankAdjustments'   => $allBankAdj,
            'recentAdjustments' => $recentAdjustments
        ];

        jsonSuccess([
            'products'    => $products,
            'options'     => $options,
            'orders'      => $orders,
            'ingredients' => $ingredients,
            'expenses'    => $expenses,
            'recipes'     => $recipes,
            'debts'       => $debts,
            'debtSummary' => $debtSummary,
            'cashSummary' => $cashSummary,
            'reports'     => [
                'todaySales'          => (float)$stats['todaySales'],
                'todayOrders'         => (int)$stats['todayOrders'],
                'pendingOrders'       => (int)$stats['pendingOrders'],
                'totalProducts'       => $activeProdCount,
                'totalIngredients'    => $totalIngCount,
                'lowStockIngredients' => $lowStockCount,
                'monthSales'          => $mSales,
                'monthCogs'           => $monthCogs,
                'monthGrossProfit'    => $mGross,
                'monthExpenses'       => $monthExp,
                'monthNetProfit'      => $mNet
            ]
        ]);
        break;

    // ---------------------------------------------------------
    // 4. CHECK NEW ORDERS (Lightweight polling for POS sound alert)
    // ---------------------------------------------------------
    case 'checkneworders':
        $currentUser = requireAuth($pdo);
        $stmt = $pdo->query("
            SELECT 
                invoice_no as invoiceNo, 
                customer_name as customerName, 
                total as netSales, 
                status, 
                created_at as createdAt 
            FROM orders 
            ORDER BY created_at DESC 
            LIMIT 15
        ");
        $recent = $stmt->fetchAll();
        jsonSuccess([
            'orders' => $recent,
            'count'  => count($recent)
        ]);
        break;

    // ---------------------------------------------------------
    // 5. CREATE ORDER (Frontend & POS)
    // ---------------------------------------------------------
    case 'createorder':
        if ($method !== 'POST') {
            jsonError('Method POST required', 405);
        }

        $invoiceNo     = trim($input['invoiceNo'] ?? '');
        $transactionId = trim($input['transactionId'] ?? '');
        $customerName  = trim($input['customerName'] ?? '-') ?: '-';
        $customerPhone = trim($input['customerPhone'] ?? '-') ?: '-';
        $paymentMethod = trim($input['paymentMethod'] ?? 'QRIS');
        $status        = trim($input['status'] ?? 'Pending');
        if ($status !== 'Completed' && $status !== 'Pending') {
            $status = 'Pending';
        }
        $notes         = trim($input['notes'] ?? '');
        $items         = $input['items'] ?? [];
        $discount      = (float)($input['discount'] ?? 0);
        $adminFee      = (float)($input['adminFee'] ?? 0);
        $packagingCost = (float)($input['packagingCost'] ?? 0);
        $otherExpense  = (float)($input['otherExpense'] ?? 0);
        $total         = (float)($input['total'] ?? 0);

        // Transaction date & time (customizable for offline / retroactive records)
        $rawDateTime   = trim($input['createdAt'] ?? $input['date'] ?? $input['orderDateTime'] ?? '');
        $createdAtTs   = !empty($rawDateTime) ? strtotime($rawDateTime) : time();
        $createdAt     = ($createdAtTs !== false) ? date('Y-m-d H:i:s', $createdAtTs) : date('Y-m-d H:i:s');

        if (empty($invoiceNo)) {
            $invoiceNo = 'DJC-' . date('Ymd-His-', $createdAtTs) . strtoupper(substr(bin2hex(random_bytes(2)), 0, 4));
        }

        if (empty($items) || !is_array($items)) {
            jsonError('Order items tidak boleh kosong');
        }

        try {
            $pdo->beginTransaction();

            // Insert into orders
            $orderStmt = $pdo->prepare("
                INSERT INTO orders (
                    invoice_no, transaction_id, customer_name, customer_phone, 
                    payment_method, status, notes, discount, admin_fee, 
                    packaging_cost, other_expense, total, created_at
                ) VALUES (
                    :invoice_no, :transaction_id, :customer_name, :customer_phone, 
                    :payment_method, :status, :notes, :discount, :admin_fee, 
                    :packaging_cost, :other_expense, :total, :created_at
                )
            ");
            $orderStmt->execute([
                ':invoice_no'     => $invoiceNo,
                ':transaction_id' => $transactionId,
                ':customer_name'  => $customerName,
                ':customer_phone' => $customerPhone,
                ':payment_method' => $paymentMethod,
                ':status'         => $status,
                ':notes'          => $notes,
                ':discount'       => $discount,
                ':admin_fee'      => $adminFee,
                ':packaging_cost' => $packagingCost,
                ':other_expense'  => $otherExpense,
                ':total'          => $total,
                ':created_at'     => $createdAt
            ]);

            $orderId = (int)$pdo->lastInsertId();

            // Insert items and decrease stock
            $itemStmt = $pdo->prepare("
                INSERT INTO order_items (
                    order_id, invoice_no, product_id, product_name, category, 
                    base_price, unit_price, qty, options_text, item_note, subtotal
                ) VALUES (
                    :order_id, :invoice_no, :product_id, :product_name, :category, 
                    :base_price, :unit_price, :qty, :options_text, :item_note, :subtotal
                )
            ");

            $stockStmt = $pdo->prepare("
                UPDATE products 
                SET stock = GREATEST(0, stock - :qty) 
                WHERE id = :product_id
            ");

            foreach ($items as $it) {
                $pId = (string)($it['productId'] ?? $it['id'] ?? '');

                // Fetch product info from database to guarantee name, category, and price are NEVER missing
                $prod = null;
                if (!empty($pId)) {
                    $pStmt = $pdo->prepare("SELECT * FROM products WHERE id = ?");
                    $pStmt->execute([$pId]);
                    $prod = $pStmt->fetch();
                }

                $pName = !empty($it['name']) && $it['name'] !== 'Menu'
                    ? (string)$it['name']
                    : ($prod ? (string)$prod['name'] : (string)($it['productName'] ?? 'Menu'));

                $pCat = !empty($it['category'])
                    ? (string)$it['category']
                    : ($prod ? (string)$prod['category'] : 'Menu');

                $bPrice = isset($it['basePrice']) && (float)$it['basePrice'] > 0
                    ? (float)$it['basePrice']
                    : ($prod ? (float)$prod['price'] : (float)($it['unitPrice'] ?? 0));

                $qty = max(1, (int)($it['qty'] ?? 1));

                // Process options & optionsText
                $optionsText = (string)($it['optionsText'] ?? '');
                $unitPrice = isset($it['unitPrice']) && (float)$it['unitPrice'] > 0
                    ? (float)$it['unitPrice']
                    : $bPrice;

                if (empty($optionsText) && !empty($it['options']) && is_array($it['options'])) {
                    $optTexts = [];
                    foreach ($it['options'] as $opt) {
                        $g = $opt['group'] ?? '';
                        $o = $opt['option'] ?? '';
                        if (!empty($g) && !empty($o)) {
                            $optTexts[] = "$g: $o";
                            if (!isset($it['unitPrice'])) {
                                $optPriceStmt = $pdo->prepare("
                                    SELECT price_add 
                                    FROM product_options 
                                    WHERE product_id = ? AND group_name = ? AND option_name = ? AND status != 'Inactive'
                                ");
                                $optPriceStmt->execute([$pId, $g, $o]);
                                $priceAdd = (float)$optPriceStmt->fetchColumn();
                                $unitPrice += $priceAdd;
                            }
                        }
                    }
                    $optionsText = implode(', ', $optTexts);
                }

                $itNote = (string)($it['itemNote'] ?? '');
                $sub = isset($it['subtotal']) && (float)$it['subtotal'] > 0
                    ? (float)$it['subtotal']
                    : ($unitPrice * $qty);

                $itemStmt->execute([
                    ':order_id'     => $orderId,
                    ':invoice_no'   => $invoiceNo,
                    ':product_id'   => $pId,
                    ':product_name' => $pName,
                    ':category'     => $pCat,
                    ':base_price'   => $bPrice,
                    ':unit_price'   => $unitPrice,
                    ':qty'          => $qty,
                    ':options_text' => $optionsText,
                    ':item_note'    => $itNote,
                    ':subtotal'     => $sub
                ]);

                if (!empty($pId)) {
                    $stockStmt->execute([
                        ':qty'        => $qty,
                        ':product_id' => $pId
                    ]);

                    // Potong stok bahan baku otomatis jika produk memiliki resep
                    $recipeDeductStmt = $pdo->prepare("
                        UPDATE ingredients i
                        JOIN product_recipes pr ON i.id = pr.ingredient_id
                        SET i.current_stock = GREATEST(0, i.current_stock - (pr.quantity * :qty))
                        WHERE pr.product_id = :product_id
                    ");
                    $recipeDeductStmt->execute([
                        ':qty'        => $qty,
                        ':product_id' => $pId
                    ]);
                }
            }

            $pdo->commit();

            // Return latest products with updated stock
            $freshProductsStmt = $pdo->query("
                SELECT id, name, category, price, cogs, stock, status, image, description, featured, has_variant as hasVariant 
                FROM products 
                WHERE status != 'Inactive'
            ");
            $freshProducts = $freshProductsStmt->fetchAll();

            jsonSuccess([
                'message'   => 'Order berhasil dibuat',
                'invoiceNo' => $invoiceNo,
                'status'    => $status,
                'total'     => $total,
                'createdAt' => $createdAt,
                'date'      => $createdAt,
                'products'  => $freshProducts
            ]);

        } catch (Exception $e) {
            $pdo->rollBack();
            jsonError('Gagal membuat order: ' . $e->getMessage(), 500);
        }
        break;

    // ---------------------------------------------------------
    // 6. SAVE PRODUCT (Create / Update Product + Options)
    // ---------------------------------------------------------
    case 'saveproduct':
        if ($method !== 'POST') jsonError('Method POST required', 405);
        $currentUser = requireAuth($pdo, 'admin');

        $id          = trim($input['id'] ?? '');
        $name        = trim($input['name'] ?? '');
        $category    = trim($input['category'] ?? 'Menu');
        $status      = trim($input['status'] ?? 'Active');
        $price       = (float)($input['price'] ?? 0);
        $cogs        = (float)($input['cogs'] ?? 0);
        $stock       = (int)($input['stock'] ?? 0);
        $featured    = !empty($input['featured']) ? 1 : 0;
        $hasVariant  = !empty($input['hasVariant']) ? 1 : 0;
        $image       = trim($input['image'] ?? '');
        $description = trim($input['description'] ?? '');
        $options     = $input['options'] ?? [];

        if (empty($name)) {
            jsonError('Nama produk wajib diisi');
        }

        try {
            $pdo->beginTransaction();

            if (empty($id)) {
                // Generate auto ID
                $maxId = (int)$pdo->query("SELECT MAX(CAST(id AS UNSIGNED)) FROM products WHERE id REGEXP '^[0-9]+$'")->fetchColumn();
                $id = (string)($maxId + 1);
            }

            // Check if product exists
            $checkStmt = $pdo->prepare("SELECT COUNT(*) FROM products WHERE id = ?");
            $checkStmt->execute([$id]);
            $exists = (bool)$checkStmt->fetchColumn();

            // If product has recipes and cogs was not explicitly entered, auto-calculate from recipe BOM
            if ($cogs <= 0 && $exists) {
                $calcStmt = $pdo->prepare("
                    SELECT COALESCE(SUM(pr.quantity * i.cost_per_unit), 0)
                    FROM product_recipes pr
                    JOIN ingredients i ON pr.ingredient_id = i.id
                    WHERE pr.product_id = ?
                ");
                $calcStmt->execute([$id]);
                $recipeCogs = (float)$calcStmt->fetchColumn();
                if ($recipeCogs > 0) {
                    $cogs = $recipeCogs;
                }
            }

            if ($exists) {
                $updateStmt = $pdo->prepare("
                    UPDATE products SET 
                        name = :name, category = :category, status = :status, 
                        price = :price, cogs = :cogs, stock = :stock, 
                        featured = :featured, has_variant = :has_variant, 
                        image = :image, description = :description 
                    WHERE id = :id
                ");
                $updateStmt->execute([
                    ':id'          => $id,
                    ':name'        => $name,
                    ':category'    => $category,
                    ':status'      => $status,
                    ':price'       => $price,
                    ':cogs'        => $cogs,
                    ':stock'       => $stock,
                    ':featured'    => $featured,
                    ':has_variant' => $hasVariant,
                    ':image'       => $image,
                    ':description' => $description
                ]);
            } else {
                $insertStmt = $pdo->prepare("
                    INSERT INTO products (
                        id, name, category, status, price, cogs, stock, 
                        featured, has_variant, image, description
                    ) VALUES (
                        :id, :name, :category, :status, :price, :cogs, :stock, 
                        :featured, :has_variant, :image, :description
                    )
                ");
                $insertStmt->execute([
                    ':id'          => $id,
                    ':name'        => $name,
                    ':category'    => $category,
                    ':status'      => $status,
                    ':price'       => $price,
                    ':cogs'        => $cogs,
                    ':stock'       => $stock,
                    ':featured'    => $featured,
                    ':has_variant' => $hasVariant,
                    ':image'       => $image,
                    ':description' => $description
                ]);
            }

            // Update options if variants enabled
            $pdo->prepare("DELETE FROM product_options WHERE product_id = ?")->execute([$id]);
            if ($hasVariant && is_array($options) && !empty($options)) {
                $optStmt = $pdo->prepare("
                    INSERT INTO product_options (
                        product_id, group_name, option_name, price_add, 
                        is_default, is_required, sort_order, status
                    ) VALUES (
                        :product_id, :group_name, :option_name, :price_add, 
                        :is_default, :is_required, :sort_order, :status
                    )
                ");
                foreach ($options as $idx => $opt) {
                    $g = trim($opt['group'] ?? '');
                    $o = trim($opt['option'] ?? '');
                    if (empty($g) || empty($o)) continue;

                    $optStmt->execute([
                        ':product_id'  => $id,
                        ':group_name'  => $g,
                        ':option_name' => $o,
                        ':price_add'   => (float)($opt['priceAdd'] ?? 0),
                        ':is_default'  => !empty($opt['default']) ? 1 : 0,
                        ':is_required' => !empty($opt['required']) ? 1 : 0,
                        ':sort_order'  => (int)($opt['sort'] ?? ($idx + 1)),
                        ':status'      => (string)($opt['status'] ?? 'Active')
                    ]);
                }
            }

            $pdo->commit();
            jsonSuccess(['message' => 'Produk berhasil disimpan', 'id' => $id]);

        } catch (Exception $e) {
            $pdo->rollBack();
            jsonError('Gagal menyimpan produk: ' . $e->getMessage(), 500);
        }
        break;

    case 'duplicateproduct':
        if ($method !== 'POST') jsonError('Method POST required', 405);
        $currentUser = requireAuth($pdo, 'admin');

        $sourceId = trim($input['id'] ?? '');
        if (empty($sourceId)) {
            jsonError('ID produk asal wajib diisi');
        }

        $srcStmt = $pdo->prepare("SELECT * FROM products WHERE id = ? LIMIT 1");
        $srcStmt->execute([$sourceId]);
        $src = $srcStmt->fetch();
        if (!$src) {
            jsonError('Produk asal tidak ditemukan', 404);
        }

        try {
            $pdo->beginTransaction();

            // Generate unique new product ID
            if (preg_match('/^[0-9]+$/', $sourceId)) {
                $maxId = (int)$pdo->query("SELECT MAX(CAST(id AS UNSIGNED)) FROM products WHERE id REGEXP '^[0-9]+$'")->fetchColumn();
                $newId = (string)($maxId + 1);
            } else {
                $baseId = preg_replace('/-COPY[0-9]*$/i', '', $sourceId);
                $baseId = substr($baseId, 0, 40);
                $suffix = '-COPY';
                $counter = 1;
                $checkStmt = $pdo->prepare("SELECT COUNT(*) FROM products WHERE id = ?");
                do {
                    $candidate = $counter === 1 ? ($baseId . $suffix) : ($baseId . $suffix . $counter);
                    $checkStmt->execute([$candidate]);
                    $exists = (bool)$checkStmt->fetchColumn();
                    $counter++;
                } while ($exists);
                $newId = $candidate;
            }

            $newName = trim($src['name']) . ' (Copy)';

            $insProd = $pdo->prepare("
                INSERT INTO products (
                    id, name, category, status, price, cogs, stock, featured, has_variant, image, description
                ) VALUES (
                    :id, :name, :category, :status, :price, :cogs, :stock, :featured, :has_variant, :image, :description
                )
            ");
            $insProd->execute([
                ':id'          => $newId,
                ':name'        => $newName,
                ':category'    => $src['category'],
                ':status'      => $src['status'],
                ':price'       => $src['price'],
                ':cogs'        => $src['cogs'],
                ':stock'       => $src['stock'],
                ':featured'    => $src['featured'],
                ':has_variant' => $src['has_variant'],
                ':image'       => $src['image'],
                ':description' => $src['description']
            ]);

            // Copy product options / variants
            $copyOpt = $pdo->prepare("
                INSERT INTO product_options (
                    product_id, group_name, option_name, price_add, is_default, is_required, sort_order, status
                )
                SELECT :new_id, group_name, option_name, price_add, is_default, is_required, sort_order, status
                FROM product_options
                WHERE product_id = :src_id
            ");
            $copyOpt->execute([':new_id' => $newId, ':src_id' => $sourceId]);

            // Copy product recipes (BOM)
            $copyRec = $pdo->prepare("
                INSERT INTO product_recipes (product_id, ingredient_id, quantity)
                SELECT :new_id, ingredient_id, quantity
                FROM product_recipes
                WHERE product_id = :src_id
            ");
            $copyRec->execute([':new_id' => $newId, ':src_id' => $sourceId]);

            $pdo->commit();
            jsonSuccess([
                'message' => 'Produk berhasil diduplikasi beserta varian & resepnya',
                'id'      => $newId,
                'name'    => $newName
            ]);
        } catch (Exception $e) {
            $pdo->rollBack();
            jsonError('Gagal menduplikasi produk: ' . $e->getMessage(), 500);
        }
        break;

    // ---------------------------------------------------------
    // 7. UPDATE ORDER STATUS
    // ---------------------------------------------------------
    case 'updateorderstatus':
        if ($method !== 'POST') jsonError('Method POST required', 405);
        $currentUser = requireAuth($pdo);
        $invoiceNo = trim($input['invoiceNo'] ?? '');
        $newStatus = trim($input['status'] ?? '');

        if (empty($invoiceNo) || empty($newStatus)) {
            jsonError('invoiceNo dan status wajib diisi');
        }

        try {
            $pdo->beginTransaction();

            $orderStmt = $pdo->prepare("SELECT id, status FROM orders WHERE invoice_no = ?");
            $orderStmt->execute([$invoiceNo]);
            $order = $orderStmt->fetch();

            if (!$order) {
                $pdo->rollBack();
                jsonError('Pesanan tidak ditemukan', 404);
            }

            $oldStatus = (string)$order['status'];
            $orderId = (int)$order['id'];

            if ($oldStatus !== $newStatus) {
                // If transitioning to 'Cancelled', kembalikan stok produk & bahan baku resep
                if ($newStatus === 'Cancelled') {
                    $itemsStmt = $pdo->prepare("SELECT product_id, qty FROM order_items WHERE order_id = ?");
                    $itemsStmt->execute([$orderId]);
                    $items = $itemsStmt->fetchAll();

                    $restoreProdStmt = $pdo->prepare("UPDATE products SET stock = stock + :qty WHERE id = :id");
                    $restoreIngStmt = $pdo->prepare("
                        UPDATE ingredients i
                        JOIN product_recipes pr ON i.id = pr.ingredient_id
                        SET i.current_stock = i.current_stock + (pr.quantity * :qty)
                        WHERE pr.product_id = :product_id
                    ");

                    foreach ($items as $it) {
                        if (!empty($it['product_id'])) {
                            $restoreProdStmt->execute([':qty' => (int)$it['qty'], ':id' => $it['product_id']]);
                            $restoreIngStmt->execute([':qty' => (int)$it['qty'], ':product_id' => $it['product_id']]);
                        }
                    }
                }
                // If transitioning FROM 'Cancelled' kembali ke status aktif, potong ulang stok
                else if ($oldStatus === 'Cancelled') {
                    $itemsStmt = $pdo->prepare("SELECT product_id, qty FROM order_items WHERE order_id = ?");
                    $itemsStmt->execute([$orderId]);
                    $items = $itemsStmt->fetchAll();

                    $deductProdStmt = $pdo->prepare("UPDATE products SET stock = GREATEST(0, stock - :qty) WHERE id = :id");
                    $deductIngStmt = $pdo->prepare("
                        UPDATE ingredients i
                        JOIN product_recipes pr ON i.id = pr.ingredient_id
                        SET i.current_stock = GREATEST(0, i.current_stock - (pr.quantity * :qty))
                        WHERE pr.product_id = :product_id
                    ");

                    foreach ($items as $it) {
                        if (!empty($it['product_id'])) {
                            $deductProdStmt->execute([':qty' => (int)$it['qty'], ':id' => $it['product_id']]);
                            $deductIngStmt->execute([':qty' => (int)$it['qty'], ':product_id' => $it['product_id']]);
                        }
                    }
                }

                $stmt = $pdo->prepare("UPDATE orders SET status = ? WHERE invoice_no = ?");
                $stmt->execute([$newStatus, $invoiceNo]);
            }

            $pdo->commit();
            jsonSuccess(['message' => "Status invoice $invoiceNo berhasil diubah ke $newStatus"]);
        } catch (Exception $e) {
            $pdo->rollBack();
            jsonError('Gagal memperbarui status order: ' . $e->getMessage(), 500);
        }
        break;

    // ---------------------------------------------------------
    // 7b. UPDATE ENTIRE ORDER (Penyesuaian Transaksi / Edit Order)
    // ---------------------------------------------------------
    case 'updateorder':
        if ($method !== 'POST') jsonError('Method POST required', 405);
        $currentUser = requireAuth($pdo);
        $invoiceNo     = trim($input['invoiceNo'] ?? '');
        $customerName  = trim($input['customerName'] ?? '-') ?: '-';
        $customerPhone = trim($input['customerPhone'] ?? '-') ?: '-';
        $paymentMethod = trim($input['paymentMethod'] ?? 'QRIS');
        $status        = trim($input['status'] ?? 'Completed');
        if ($status !== 'Completed' && $status !== 'Pending' && $status !== 'Processed' && $status !== 'Cancelled') {
            $status = 'Completed';
        }
        $notes         = trim($input['notes'] ?? '');
        $items         = $input['items'] ?? [];
        $total         = (float)($input['total'] ?? 0);

        // Optional custom date
        $rawDateTime   = trim($input['createdAt'] ?? $input['date'] ?? $input['orderDateTime'] ?? '');

        if (empty($invoiceNo)) {
            jsonError('invoiceNo wajib diisi');
        }
        if (empty($items) || !is_array($items)) {
            jsonError('Order items tidak boleh kosong');
        }

        try {
            $pdo->beginTransaction();

            $orderStmt = $pdo->prepare("SELECT id, status, created_at FROM orders WHERE invoice_no = ?");
            $orderStmt->execute([$invoiceNo]);
            $existingOrder = $orderStmt->fetch();

            if (!$existingOrder) {
                $pdo->rollBack();
                jsonError('Pesanan tidak ditemukan', 404);
            }

            $orderId = (int)$existingOrder['id'];
            $oldStatus = (string)$existingOrder['status'];

            // 1. If old status was NOT 'Cancelled', restore the old items' stock and ingredient stock
            if ($oldStatus !== 'Cancelled') {
                $oldItemsStmt = $pdo->prepare("SELECT product_id, qty FROM order_items WHERE order_id = ?");
                $oldItemsStmt->execute([$orderId]);
                $oldItems = $oldItemsStmt->fetchAll();

                $restoreProdStmt = $pdo->prepare("UPDATE products SET stock = stock + :qty WHERE id = :id");
                $restoreIngStmt = $pdo->prepare("
                    UPDATE ingredients i
                    JOIN product_recipes pr ON i.id = pr.ingredient_id
                    SET i.current_stock = i.current_stock + (pr.quantity * :qty)
                    WHERE pr.product_id = :product_id
                ");

                foreach ($oldItems as $it) {
                    if (!empty($it['product_id'])) {
                        $restoreProdStmt->execute([':qty' => (int)$it['qty'], ':id' => $it['product_id']]);
                        $restoreIngStmt->execute([':qty' => (int)$it['qty'], ':product_id' => $it['product_id']]);
                    }
                }
            }

            // 2. Delete old order items
            $delStmt = $pdo->prepare("DELETE FROM order_items WHERE order_id = ?");
            $delStmt->execute([$orderId]);

            // 3. Insert updated order items and deduct stock (if status != 'Cancelled')
            $itemStmt = $pdo->prepare("
                INSERT INTO order_items (
                    order_id, invoice_no, product_id, product_name, category, 
                    base_price, unit_price, qty, options_text, item_note, subtotal
                ) VALUES (
                    :order_id, :invoice_no, :product_id, :product_name, :category, 
                    :base_price, :unit_price, :qty, :options_text, :item_note, :subtotal
                )
            ");

            $stockStmt = $pdo->prepare("
                UPDATE products 
                SET stock = GREATEST(0, stock - :qty) 
                WHERE id = :product_id
            ");

            $recipeDeductStmt = $pdo->prepare("
                UPDATE ingredients i
                JOIN product_recipes pr ON i.id = pr.ingredient_id
                SET i.current_stock = GREATEST(0, i.current_stock - (pr.quantity * :qty))
                WHERE pr.product_id = :product_id
            ");

            $calculatedTotal = 0;

            foreach ($items as $item) {
                $pId = $item['productId'] ?? null;
                $qty = max(1, (int)($item['qty'] ?? 1));

                // Fetch product info
                $prod = null;
                if (!empty($pId)) {
                    $pStmt = $pdo->prepare("SELECT * FROM products WHERE id = ?");
                    $pStmt->execute([$pId]);
                    $prod = $pStmt->fetch();
                }

                $pName     = $prod ? $prod['name'] : ($item['name'] ?? 'Custom Item');
                $category  = $prod ? $prod['category'] : 'Menu';
                $basePrice = $prod ? (float)$prod['price'] : (float)($item['unitPrice'] ?? 0);

                // Options calculation
                $optionsText = '';
                $unitPrice   = $basePrice;

                if (!empty($item['options']) && is_array($item['options'])) {
                    $optTexts = [];
                    foreach ($item['options'] as $opt) {
                        $g = $opt['group'] ?? '';
                        $o = $opt['option'] ?? '';
                        if (!empty($g) && !empty($o)) {
                            $optTexts[] = "$g: $o";
                            $optPriceStmt = $pdo->prepare("
                                SELECT price_add 
                                FROM product_options 
                                WHERE product_id = ? AND group_name = ? AND option_name = ? AND status != 'Inactive'
                            ");
                            $optPriceStmt->execute([$pId, $g, $o]);
                            $priceAdd = (float)$optPriceStmt->fetchColumn();
                            $unitPrice += $priceAdd;
                        }
                    }
                    $optionsText = implode(', ', $optTexts);
                }

                $subtotal = $unitPrice * $qty;
                $calculatedTotal += $subtotal;

                $itemStmt->execute([
                    ':order_id'      => $orderId,
                    ':invoice_no'    => $invoiceNo,
                    ':product_id'    => $pId,
                    ':product_name'  => $pName,
                    ':category'      => $category,
                    ':base_price'    => $basePrice,
                    ':unit_price'    => $unitPrice,
                    ':qty'           => $qty,
                    ':options_text'  => $optionsText,
                    ':item_note'     => trim($item['itemNote'] ?? ''),
                    ':subtotal'      => $subtotal
                ]);

                // Deduct stock if new status is NOT 'Cancelled'
                if ($status !== 'Cancelled' && !empty($pId)) {
                    $stockStmt->execute([
                        ':qty'        => $qty,
                        ':product_id' => $pId
                    ]);

                    $recipeDeductStmt->execute([
                        ':qty'        => $qty,
                        ':product_id' => $pId
                    ]);
                }
            }

            $finalTotal = $total > 0 ? $total : $calculatedTotal;

            // 4. Update order record (including created_at if provided)
            $createdAt = $existingOrder['created_at'];
            if (!empty($rawDateTime)) {
                $ts = strtotime($rawDateTime);
                if ($ts !== false) {
                    $createdAt = date('Y-m-d H:i:s', $ts);
                }
            }

            $updateOrderStmt = $pdo->prepare("
                UPDATE orders SET 
                    customer_name  = :customer_name,
                    customer_phone = :customer_phone,
                    payment_method = :payment_method,
                    status         = :status,
                    notes          = :notes,
                    total          = :total,
                    created_at     = :created_at
                WHERE id = :id
            ");
            $updateOrderStmt->execute([
                ':customer_name'  => $customerName,
                ':customer_phone' => $customerPhone,
                ':payment_method' => $paymentMethod,
                ':status'         => $status,
                ':notes'          => $notes,
                ':total'          => $finalTotal,
                ':created_at'     => $createdAt,
                ':id'             => $orderId
            ]);

            $pdo->commit();

            // Return fresh products
            $freshProductsStmt = $pdo->query("
                SELECT id, name, category, price, cogs, stock, status, image, description, featured, has_variant as hasVariant 
                FROM products 
                WHERE status != 'Inactive'
            ");
            $freshProducts = $freshProductsStmt->fetchAll();

            jsonSuccess([
                'message'   => "Transaksi $invoiceNo berhasil diperbarui & disesuaikan",
                'invoiceNo' => $invoiceNo,
                'status'    => $status,
                'total'     => $finalTotal,
                'createdAt' => $createdAt,
                'date'      => $createdAt,
                'products'  => $freshProducts
            ]);
        } catch (Exception $e) {
            $pdo->rollBack();
            jsonError('Gagal memperbarui order: ' . $e->getMessage(), 500);
        }
        break;

    // ---------------------------------------------------------
    // 7b. DELETE ORDER / TRANSACTION
    // ---------------------------------------------------------
    case 'deleteorder':
        if ($method !== 'POST') jsonError('Method POST required', 405);
        $currentUser = requireAuth($pdo, 'admin');

        $invoiceNo = trim($input['invoiceNo'] ?? '');
        $orderId = (int)($input['id'] ?? 0);

        if (empty($invoiceNo) && $orderId <= 0) {
            jsonError('invoiceNo atau ID order wajib diisi', 400);
        }

        try {
            $pdo->beginTransaction();

            if (!empty($invoiceNo)) {
                $stmt = $pdo->prepare("SELECT id, invoice_no, status FROM orders WHERE invoice_no = ?");
                $stmt->execute([$invoiceNo]);
            } else {
                $stmt = $pdo->prepare("SELECT id, invoice_no, status FROM orders WHERE id = ?");
                $stmt->execute([$orderId]);
            }
            $order = $stmt->fetch();

            if (!$order) {
                $pdo->rollBack();
                jsonError('Transaksi tidak ditemukan', 404);
            }

            $realId = (int)$order['id'];
            $realInvoiceNo = (string)$order['invoice_no'];
            $status = (string)$order['status'];

            // Jika status order bukan 'Cancelled', kembalikan stok produk & bahan baku resep
            if ($status !== 'Cancelled') {
                $itemsStmt = $pdo->prepare("SELECT product_id, qty FROM order_items WHERE order_id = ?");
                $itemsStmt->execute([$realId]);
                $items = $itemsStmt->fetchAll();

                $restoreProdStmt = $pdo->prepare("UPDATE products SET stock = stock + :qty WHERE id = :id");
                $restoreIngStmt = $pdo->prepare("
                    UPDATE ingredients i
                    JOIN product_recipes pr ON i.id = pr.ingredient_id
                    SET i.current_stock = i.current_stock + (pr.quantity * :qty)
                    WHERE pr.product_id = :product_id
                ");

                foreach ($items as $it) {
                    if (!empty($it['product_id'])) {
                        $restoreProdStmt->execute([':qty' => (int)$it['qty'], ':id' => $it['product_id']]);
                        $restoreIngStmt->execute([':qty' => (int)$it['qty'], ':product_id' => $it['product_id']]);
                    }
                }
            }

            // Hapus order_items dan orders
            $pdo->prepare("DELETE FROM order_items WHERE order_id = ?")->execute([$realId]);
            $pdo->prepare("DELETE FROM orders WHERE id = ?")->execute([$realId]);

            $pdo->commit();

            jsonSuccess([
                'message'   => "Transaksi $realInvoiceNo berhasil dihapus permanen.",
                'invoiceNo' => $realInvoiceNo
            ]);
        } catch (Exception $e) {
            $pdo->rollBack();
            jsonError('Gagal menghapus transaksi: ' . $e->getMessage(), 500);
        }
        break;

    // ---------------------------------------------------------
    // 8. DELETE PRODUCT
    // ---------------------------------------------------------
    case 'deleteproduct':
        if ($method !== 'POST') jsonError('Method POST required', 405);
        $currentUser = requireAuth($pdo, 'admin');
        $id = trim($input['id'] ?? '');
        if (empty($id)) jsonError('ID produk wajib diisi');

        // Delete product (cascades to options)
        $stmt = $pdo->prepare("DELETE FROM products WHERE id = ?");
        $stmt->execute([$id]);

        jsonSuccess(['message' => "Produk $id berhasil dihapus"]);
        break;

    // ---------------------------------------------------------
    // 9. MARK QRIS DOWNLOADED
    // ---------------------------------------------------------
    case 'markqrisdownloaded':
        $invoiceNo = trim($input['invoiceNo'] ?? '');
        if (!empty($invoiceNo)) {
            $stmt = $pdo->prepare("UPDATE orders SET qris_downloaded = 1 WHERE invoice_no = ?");
            $stmt->execute([$invoiceNo]);
        }
        jsonSuccess(['message' => 'QRIS download tercatat']);
        break;

    // ---------------------------------------------------------
    // 10. INGREDIENTS (MASTER BAHAN BAKU)
    // ---------------------------------------------------------
    case 'getingredients':
        $currentUser = requireAuth($pdo);
        $stmt = $pdo->query("SELECT * FROM ingredients ORDER BY name ASC");
        jsonSuccess(['ingredients' => $stmt->fetchAll()]);
        break;

    case 'saveingredient':
        if ($method !== 'POST') jsonError('Method POST required', 405);
        $currentUser = requireAuth($pdo, 'admin');

        $id          = (int)($input['id'] ?? 0);
        $code        = trim($input['code'] ?? '');
        $name        = trim($input['name'] ?? '');
        $unit        = trim($input['unit'] ?? 'gram');
        $costPerUnit = (float)($input['costPerUnit'] ?? 0);
        $stock       = (float)($input['stock'] ?? 0);
        $minStock    = (float)($input['minStock'] ?? 0);

        if (empty($code) || empty($name)) jsonError('Kode dan nama bahan wajib diisi');

        if ($id > 0) {
            $stmt = $pdo->prepare("
                UPDATE ingredients 
                SET code = ?, name = ?, unit = ?, cost_per_unit = ?, current_stock = ?, min_stock = ?
                WHERE id = ?
            ");
            $stmt->execute([$code, $name, $unit, $costPerUnit, $stock, $minStock, $id]);
        } else {
            $stmt = $pdo->prepare("
                INSERT INTO ingredients (code, name, unit, cost_per_unit, current_stock, min_stock)
                VALUES (?, ?, ?, ?, ?, ?)
            ");
            $stmt->execute([$code, $name, $unit, $costPerUnit, $stock, $minStock]);
            $id = (int)$pdo->lastInsertId();
        }

        // Recalculate HPP otomatis untuk semua produk yang memakai bahan ini
        $pdo->prepare("
            UPDATE products p
            SET p.cogs = COALESCE((
                SELECT SUM(pr.quantity * i.cost_per_unit)
                FROM product_recipes pr
                JOIN ingredients i ON pr.ingredient_id = i.id
                WHERE pr.product_id = p.id
            ), p.cogs)
            WHERE p.id IN (SELECT product_id FROM product_recipes WHERE ingredient_id = ?)
        ")->execute([$id]);

        jsonSuccess(['message' => 'Bahan baku berhasil disimpan dan HPP produk terkait telah diperbarui', 'id' => $id]);
        break;

    case 'deleteingredient':
        if ($method !== 'POST') jsonError('Method POST required', 405);
        $currentUser = requireAuth($pdo, 'admin');
        $id = (int)($input['id'] ?? 0);
        if ($id <= 0) jsonError('ID bahan wajib diisi');

        $stmt = $pdo->prepare("DELETE FROM ingredients WHERE id = ?");
        $stmt->execute([$id]);
        jsonSuccess(['message' => 'Bahan baku berhasil dihapus']);
        break;

    // ---------------------------------------------------------
    // 11. RESTOCK BAHAN BAKU (DENGAN MOVING AVERAGE COST)
    // ---------------------------------------------------------
    case 'restockingredient':
        if ($method !== 'POST') jsonError('Method POST required', 405);
        $currentUser = requireAuth($pdo);

        $ingredientId  = (int)($input['ingredientId'] ?? 0);
        $quantity      = (float)($input['quantity'] ?? 0);
        $totalCost     = (float)($input['totalCost'] ?? 0);
        $supplier      = trim($input['supplier'] ?? 'Supplier');
        $purchasedAt   = trim($input['purchasedAt'] ?? date('Y-m-d'));
        $recordExpense = !empty($input['recordExpense']);

        if ($ingredientId <= 0 || $quantity <= 0 || $totalCost <= 0) {
            jsonError('Data pembelian tidak lengkap (ingredientId, quantity, totalCost wajib valid)');
        }

        try {
            $pdo->beginTransaction();

            // Ambil data bahan saat ini
            $stmt = $pdo->prepare("SELECT * FROM ingredients WHERE id = ?");
            $stmt->execute([$ingredientId]);
            $ing = $stmt->fetch();
            if (!$ing) jsonError('Bahan baku tidak ditemukan');

            $oldStock = (float)$ing['current_stock'];
            $oldCost  = (float)$ing['cost_per_unit'];

            // Rumus Moving Average Cost
            $newStock = $oldStock + $quantity;
            $newCostPerUnit = $newStock > 0 
                ? (($oldStock * $oldCost) + $totalCost) / $newStock 
                : ($totalCost / $quantity);

            // Update stok dan harga rata-rata bahan
            $updIng = $pdo->prepare("
                UPDATE ingredients 
                SET current_stock = :new_stock, cost_per_unit = :new_cost 
                WHERE id = :id
            ");
            $updIng->execute([
                ':new_stock' => $newStock,
                ':new_cost'  => $newCostPerUnit,
                ':id'        => $ingredientId
            ]);

            // Catat ke riwayat pembelian
            $purchaseNo = 'PO-' . date('Ymd-His') . '-' . strtoupper(substr(bin2hex(random_bytes(2)), 0, 4));
            $insPurchase = $pdo->prepare("
                INSERT INTO ingredient_purchases (
                    purchase_no, ingredient_id, quantity, total_cost, unit_cost, supplier, purchased_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
            ");
            $insPurchase->execute([
                $purchaseNo, $ingredientId, $quantity, $totalCost, ($totalCost / $quantity), $supplier, $purchasedAt
            ]);

            // Jika dicatat ke tabel pengeluaran operasional
            if ($recordExpense) {
                $expNo = 'EXP-' . date('Ymd-His') . '-' . strtoupper(substr(bin2hex(random_bytes(2)), 0, 4));
                $insExp = $pdo->prepare("
                    INSERT INTO expenses (expense_no, category, title, amount, notes, expense_date)
                    VALUES (?, 'Bahan Baku', ?, ?, ?, ?)
                ");
                $insExp->execute([
                    $expNo,
                    "Beli " . $ing['name'] . " ($quantity " . $ing['unit'] . ")",
                    $totalCost,
                    "Pembelian $purchaseNo dari $supplier",
                    $purchasedAt
                ]);
            }

            // Recalculate HPP untuk semua produk yang menggunakan bahan ini
            $pdo->prepare("
                UPDATE products p
                SET p.cogs = COALESCE((
                    SELECT SUM(pr.quantity * i.cost_per_unit)
                    FROM product_recipes pr
                    JOIN ingredients i ON pr.ingredient_id = i.id
                    WHERE pr.product_id = p.id
                ), p.cogs)
                WHERE p.id IN (SELECT product_id FROM product_recipes WHERE ingredient_id = ?)
            ")->execute([$ingredientId]);

            $pdo->commit();

            jsonSuccess([
                'message'        => 'Restock berhasil dicatat dan HPP produk terkait telah disinkronkan',
                'newStock'       => $newStock,
                'newCostPerUnit' => $newCostPerUnit
            ]);
        } catch (Exception $e) {
            $pdo->rollBack();
            jsonError('Gagal memproses restock: ' . $e->getMessage(), 500);
        }
        break;

    // ---------------------------------------------------------
    // 12. RECIPES & HPP CALCULATOR (BOM)
    // ---------------------------------------------------------
    case 'getrecipes':
        $currentUser = requireAuth($pdo);
        $productId = trim($_GET['productId'] ?? '');
        $sql = "
            SELECT 
                pr.id, pr.product_id as productId, pr.ingredient_id as ingredientId, 
                i.name as ingredientName, i.unit, 
                CAST(i.cost_per_unit AS DECIMAL(12,2)) as costPerUnit, 
                CAST(pr.quantity AS DECIMAL(10,2)) as quantity, 
                CAST(pr.quantity * i.cost_per_unit AS DECIMAL(12,2)) as subtotalCost 
            FROM product_recipes pr 
            JOIN ingredients i ON pr.ingredient_id = i.id 
        ";
        if (!empty($productId)) {
            $stmt = $pdo->prepare($sql . " WHERE pr.product_id = ? ORDER BY i.name");
            $stmt->execute([$productId]);
        } else {
            $stmt = $pdo->query($sql . " ORDER BY pr.product_id, i.name");
        }
        jsonSuccess(['recipes' => $stmt->fetchAll()]);
        break;

    case 'saverecipe':
        if ($method !== 'POST') jsonError('Method POST required', 405);
        $currentUser = requireAuth($pdo, 'admin');

        $productId = trim($input['productId'] ?? '');
        $items     = $input['items'] ?? [];

        if (empty($productId)) jsonError('productId wajib diisi');

        try {
            $pdo->beginTransaction();

            $pdo->prepare("DELETE FROM product_recipes WHERE product_id = ?")->execute([$productId]);

            if (is_array($items) && !empty($items)) {
                $ins = $pdo->prepare("INSERT INTO product_recipes (product_id, ingredient_id, quantity) VALUES (?, ?, ?)");
                foreach ($items as $item) {
                    $ingId = (int)($item['ingredientId'] ?? 0);
                    $qty = (float)($item['quantity'] ?? 0);
                    if ($ingId > 0 && $qty > 0) {
                        $ins->execute([$productId, $ingId, $qty]);
                    }
                }
            }

            // Hitung total HPP otomatis
            $calcStmt = $pdo->prepare("
                SELECT COALESCE(SUM(pr.quantity * i.cost_per_unit), 0)
                FROM product_recipes pr
                JOIN ingredients i ON pr.ingredient_id = i.id
                WHERE pr.product_id = ?
            ");
            $calcStmt->execute([$productId]);
            $cogs = (float)$calcStmt->fetchColumn();

            // Update cogs di tabel products
            $upd = $pdo->prepare("UPDATE products SET cogs = ? WHERE id = ?");
            $upd->execute([$cogs, $productId]);

            $pdo->commit();
            jsonSuccess([
                'message'   => 'Resep berhasil disimpan dan HPP produk otomatis diperbarui',
                'productId' => $productId,
                'cogs'      => $cogs
            ]);
        } catch (Exception $e) {
            $pdo->rollBack();
            jsonError('Gagal menyimpan resep: ' . $e->getMessage(), 500);
        }
        break;

    // ---------------------------------------------------------
    // 13. EXPENSES (PENGELUARAN OPERASIONAL: GAJI, SERVIS, DLL)
    // ---------------------------------------------------------
    case 'getexpenses':
        $currentUser = requireAuth($pdo);
        $limit = isset($_GET['limit']) ? max(1, min(200, (int)$_GET['limit'])) : 100;
        $category = trim($_GET['category'] ?? '');

        $sql = "SELECT * FROM expenses ";
        $params = [];
        if (!empty($category) && $category !== 'Semua') {
            $sql .= " WHERE category = :cat ";
            $params[':cat'] = $category;
        }
        $sql .= " ORDER BY expense_date DESC, id DESC LIMIT :lim";

        $stmt = $pdo->prepare($sql);
        foreach ($params as $k => $v) $stmt->bindValue($k, $v);
        $stmt->bindValue(':lim', $limit, PDO::PARAM_INT);
        $stmt->execute();

        jsonSuccess(['expenses' => $stmt->fetchAll()]);
        break;

    case 'saveexpense':
        if ($method !== 'POST') jsonError('Method POST required', 405);
        $currentUser = requireAuth($pdo);

        $id            = (int)($input['id'] ?? 0);
        $category      = trim($input['category'] ?? 'Operasional');
        $title         = trim($input['title'] ?? '');
        $amount        = (float)($input['amount'] ?? 0);
        $paymentSource = trim($input['paymentSource'] ?? 'Kas Tunai (Laci)');
        if (!in_array($paymentSource, ['Kas Tunai (Laci)', 'Transfer Bank'])) {
            $paymentSource = 'Kas Tunai (Laci)';
        }
        $notes         = trim($input['notes'] ?? '');
        $expenseDate   = trim($input['expenseDate'] ?? date('Y-m-d'));

        if (empty($title) || $amount <= 0) jsonError('Judul dan nominal pengeluaran wajib valid');

        if ($id > 0) {
            $stmt = $pdo->prepare("
                UPDATE expenses 
                SET category = ?, title = ?, amount = ?, payment_source = ?, notes = ?, expense_date = ?
                WHERE id = ?
            ");
            $stmt->execute([$category, $title, $amount, $paymentSource, $notes, $expenseDate, $id]);
        } else {
            $expNo = 'EXP-' . date('Ymd-His') . '-' . strtoupper(substr(bin2hex(random_bytes(2)), 0, 4));
            $stmt = $pdo->prepare("
                INSERT INTO expenses (expense_no, category, title, amount, payment_source, notes, expense_date)
                VALUES (?, ?, ?, ?, ?, ?, ?)
            ");
            $stmt->execute([$expNo, $category, $title, $amount, $paymentSource, $notes, $expenseDate]);
            $id = (int)$pdo->lastInsertId();
        }

        jsonSuccess(['message' => 'Pengeluaran berhasil dicatat', 'id' => $id]);
        break;

    case 'deleteexpense':
        if ($method !== 'POST') jsonError('Method POST required', 405);
        $currentUser = requireAuth($pdo, 'admin');
        $id = (int)($input['id'] ?? 0);
        if ($id <= 0) jsonError('ID pengeluaran wajib diisi');

        $stmt = $pdo->prepare("DELETE FROM expenses WHERE id = ?");
        $stmt->execute([$id]);
        jsonSuccess(['message' => 'Pengeluaran berhasil dihapus']);
        break;

    // ---------------------------------------------------------
    // 13B. DEBTS & REPAYMENTS (MANAJEMEN HUTANG & CICILAN MODAL)
    // ---------------------------------------------------------
    case 'savedebt':
        if ($method !== 'POST') jsonError('Method POST required', 405);
        $currentUser = requireAuth($pdo, 'admin');

        $id             = (int)($input['id'] ?? 0);
        $creditorName   = trim($input['creditorName'] ?? '');
        $loanAmount     = (float)($input['loanAmount'] ?? 0);
        $depositAccount = trim($input['depositAccount'] ?? 'Transfer Bank');
        if (!in_array($depositAccount, ['Transfer Bank', 'Kas Tunai (Laci)'])) {
            $depositAccount = 'Transfer Bank';
        }
        $loanDate       = trim($input['loanDate'] ?? '') ?: date('Y-m-d');
        $dueDate        = trim($input['dueDate'] ?? '') ?: null;
        $tenorMonths    = (int)($input['tenorMonths'] ?? 0);
        $interestRate   = (float)($input['interestRate'] ?? 0);
        $notes          = trim($input['notes'] ?? '');
        $status         = trim($input['status'] ?? 'Active');

        if (empty($creditorName)) jsonError('Nama kreditur / pemberi pinjaman wajib diisi');
        if ($loanAmount <= 0) jsonError('Nominal pokok pinjaman harus lebih besar dari 0');

        if ($id > 0) {
            $stmt = $pdo->prepare("
                UPDATE debts 
                SET creditor_name = :creditor_name, loan_amount = :loan_amount, deposit_account = :deposit_account,
                    loan_date = :loan_date, due_date = :due_date, tenor_months = :tenor_months, 
                    interest_rate = :interest_rate, notes = :notes, status = :status
                WHERE id = :id
            ");
            $stmt->execute([
                ':creditor_name'    => $creditorName,
                ':loan_amount'      => $loanAmount,
                ':deposit_account'  => $depositAccount,
                ':loan_date'        => $loanDate,
                ':due_date'         => $dueDate,
                ':tenor_months'     => $tenorMonths,
                ':interest_rate'    => $interestRate,
                ':notes'            => $notes,
                ':status'           => $status,
                ':id'               => $id
            ]);
        } else {
            $debtNo = 'DBT-' . date('Ymd') . '-' . strtoupper(substr(bin2hex(random_bytes(2)), 0, 4));
            $stmt = $pdo->prepare("
                INSERT INTO debts (debt_no, creditor_name, loan_amount, deposit_account, loan_date, due_date, tenor_months, interest_rate, notes, status)
                VALUES (:debt_no, :creditor_name, :loan_amount, :deposit_account, :loan_date, :due_date, :tenor_months, :interest_rate, :notes, :status)
            ");
            $stmt->execute([
                ':debt_no'          => $debtNo,
                ':creditor_name'    => $creditorName,
                ':loan_amount'      => $loanAmount,
                ':deposit_account'  => $depositAccount,
                ':loan_date'        => $loanDate,
                ':due_date'         => $dueDate,
                ':tenor_months'     => $tenorMonths,
                ':interest_rate'    => $interestRate,
                ':notes'            => $notes,
                ':status'           => $status
            ]);
            $id = (int)$pdo->lastInsertId();
        }

        jsonSuccess(['message' => 'Data pinjaman berhasil disimpan', 'id' => $id]);
        break;

    case 'deletedebt':
        if ($method !== 'POST') jsonError('Method POST required', 405);
        $currentUser = requireAuth($pdo, 'admin');
        $id = (int)($input['id'] ?? 0);
        if ($id <= 0) jsonError('ID pinjaman tidak valid');

        $stmt = $pdo->prepare("DELETE FROM debts WHERE id = :id");
        $stmt->execute([':id' => $id]);
        jsonSuccess(['message' => 'Data pinjaman berhasil dihapus']);
        break;

    case 'savedebtpayment':
        if ($method !== 'POST') jsonError('Method POST required', 405);
        $currentUser = requireAuth($pdo, 'admin');

        $id            = (int)($input['id'] ?? 0);
        $debtId        = (int)($input['debtId'] ?? 0);
        $paymentDate   = trim($input['paymentDate'] ?? '') ?: date('Y-m-d');
        $amount        = (float)($input['amount'] ?? 0);
        $paymentMethod = trim($input['paymentMethod'] ?? 'Transfer Bank');
        $notes         = trim($input['notes'] ?? '');

        if ($debtId <= 0) jsonError('Pilih pinjaman yang akan dicicil');
        if ($amount <= 0) jsonError('Nominal pembayaran cicilan harus lebih besar dari 0');

        $debtStmt = $pdo->prepare("SELECT id, loan_amount, creditor_name FROM debts WHERE id = :id");
        $debtStmt->execute([':id' => $debtId]);
        $debt = $debtStmt->fetch();
        if (!$debt) jsonError('Data pinjaman tidak ditemukan');

        if ($id > 0) {
            $stmt = $pdo->prepare("
                UPDATE debt_payments 
                SET payment_date = :payment_date, amount = :amount, 
                    payment_method = :payment_method, notes = :notes
                WHERE id = :id AND debt_id = :debt_id
            ");
            $stmt->execute([
                ':payment_date'   => $paymentDate,
                ':amount'         => $amount,
                ':payment_method' => $paymentMethod,
                ':notes'          => $notes,
                ':id'             => $id,
                ':debt_id'        => $debtId
            ]);
        } else {
            $paymentNo = 'PAY-DBT-' . date('Ymd') . '-' . strtoupper(substr(bin2hex(random_bytes(2)), 0, 4));
            $stmt = $pdo->prepare("
                INSERT INTO debt_payments (debt_id, payment_no, payment_date, amount, payment_method, notes)
                VALUES (:debt_id, :payment_no, :payment_date, :amount, :payment_method, :notes)
            ");
            $stmt->execute([
                ':debt_id'        => $debtId,
                ':payment_no'     => $paymentNo,
                ':payment_date'   => $paymentDate,
                ':amount'         => $amount,
                ':payment_method' => $paymentMethod,
                ':notes'          => $notes
            ]);
            $id = (int)$pdo->lastInsertId();
        }

        // Auto-update status hutang jika sudah lunas
        $totalPaidStmt = $pdo->prepare("SELECT COALESCE(SUM(amount), 0) FROM debt_payments WHERE debt_id = :debt_id");
        $totalPaidStmt->execute([':debt_id' => $debtId]);
        $totalPaid = (float)$totalPaidStmt->fetchColumn();

        $newStatus = ($totalPaid >= (float)$debt['loan_amount']) ? 'Paid Off' : 'Active';
        $updDebt = $pdo->prepare("UPDATE debts SET status = :status WHERE id = :id");
        $updDebt->execute([':status' => $newStatus, ':id' => $debtId]);

        jsonSuccess([
            'message'    => 'Pembayaran cicilan berhasil dicatat',
            'id'         => $id,
            'debtId'     => $debtId,
            'totalPaid'  => $totalPaid,
            'remaining'  => max(0, (float)$debt['loan_amount'] - $totalPaid),
            'debtStatus' => $newStatus
        ]);
        break;

    case 'deletedebtpayment':
        if ($method !== 'POST') jsonError('Method POST required', 405);
        $currentUser = requireAuth($pdo, 'admin');
        $id = (int)($input['id'] ?? 0);
        if ($id <= 0) jsonError('ID cicilan tidak valid');

        $pStmt = $pdo->prepare("SELECT debt_id FROM debt_payments WHERE id = :id");
        $pStmt->execute([':id' => $id]);
        $debtId = (int)$pStmt->fetchColumn();

        $stmt = $pdo->prepare("DELETE FROM debt_payments WHERE id = :id");
        $stmt->execute([':id' => $id]);

        if ($debtId > 0) {
            $debt = $pdo->query("SELECT loan_amount FROM debts WHERE id = $debtId")->fetch();
            if ($debt) {
                $totalPaid = (float)$pdo->query("SELECT COALESCE(SUM(amount), 0) FROM debt_payments WHERE debt_id = $debtId")->fetchColumn();
                $newStatus = ($totalPaid >= (float)$debt['loan_amount']) ? 'Paid Off' : 'Active';
                $pdo->prepare("UPDATE debts SET status = :status WHERE id = :id")->execute([':status' => $newStatus, ':id' => $debtId]);
            }
        }

        jsonSuccess(['message' => 'Catatan cicilan berhasil dihapus']);
        break;

    case 'savecashadjustment':
        if ($method !== 'POST') jsonError('Method POST required', 405);
        $currentUser = requireAuth($pdo, 'admin');

        $drawerTarget   = isset($input['drawerTarget']) && $input['drawerTarget'] !== '' ? (float)$input['drawerTarget'] : null;
        $bankTarget     = isset($input['bankTarget']) && $input['bankTarget'] !== '' ? (float)$input['bankTarget'] : null;
        $adjustmentDate = trim($input['adjustmentDate'] ?? '') ?: date('Y-m-d');
        $notes          = trim($input['notes'] ?? '');

        if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $adjustmentDate)) {
            $adjustmentDate = date('Y-m-d');
        }

        if ($drawerTarget === null && $bankTarget === null) {
            jsonError('Masukkan target saldo untuk Kas Laci atau Kas Bank.');
        }

        // Query current balance before adjustment
        $curDrawer = (float)$pdo->query("
            SELECT 
                (COALESCE((SELECT SUM(total) FROM orders WHERE payment_method = 'Tunai' AND status != 'Cancelled'), 0)
                 + COALESCE((SELECT SUM(loan_amount) FROM debts WHERE deposit_account = 'Kas Tunai (Laci)'), 0)
                 + COALESCE((SELECT SUM(amount) FROM cash_adjustments WHERE account_type = 'Kas Tunai (Laci)'), 0))
                - (COALESCE((SELECT SUM(amount) FROM expenses WHERE payment_source = 'Kas Tunai (Laci)' AND category NOT IN ('Setor Kas ke Bank', 'Transfer Kas ke Bank')), 0)
                 + COALESCE((SELECT SUM(amount) FROM debt_payments WHERE payment_method IN ('Kas Kafe / Tunai', 'Kas Tunai')), 0)
                 + COALESCE((SELECT SUM(amount) FROM expenses WHERE category IN ('Setor Kas ke Bank', 'Transfer Kas ke Bank')), 0))
        ")->fetchColumn();

        $curBank = (float)$pdo->query("
            SELECT 
                (COALESCE((SELECT SUM(total) FROM orders WHERE payment_method = 'QRIS' AND status != 'Cancelled'), 0)
                 + COALESCE((SELECT SUM(loan_amount) FROM debts WHERE deposit_account != 'Kas Tunai (Laci)' OR deposit_account IS NULL), 0)
                 + COALESCE((SELECT SUM(amount) FROM expenses WHERE category IN ('Setor Kas ke Bank', 'Transfer Kas ke Bank')), 0)
                 + COALESCE((SELECT SUM(amount) FROM cash_adjustments WHERE account_type = 'Transfer Bank'), 0))
                - (COALESCE((SELECT SUM(amount) FROM expenses WHERE payment_source = 'Transfer Bank' AND category NOT IN ('Setor Kas ke Bank', 'Transfer Kas ke Bank')), 0)
                 + COALESCE((SELECT SUM(amount) FROM debt_payments WHERE payment_method NOT IN ('Kas Kafe / Tunai', 'Kas Tunai')), 0))
        ")->fetchColumn();

        $insertedCount = 0;
        $insStmt = $pdo->prepare("
            INSERT INTO cash_adjustments 
            (adjustment_date, account_type, adjustment_type, amount, notes, created_by)
            VALUES (:adj_date, :account_type, :adj_type, :amount, :notes, :created_by)
        ");

        $baseNote = $notes ? $notes : 'Penyesuaian saldo uang kas';

        if ($drawerTarget !== null) {
            $diffDrawer = round($drawerTarget - $curDrawer, 2);
            if (abs($diffDrawer) > 0.001) {
                $noteWithDiff = $baseNote . " (Penyesuaian laci dari Rp " . number_format($curDrawer, 0, ',', '.') . " ke Rp " . number_format($drawerTarget, 0, ',', '.') . ")";
                $insStmt->execute([
                    ':adj_date'     => $adjustmentDate,
                    ':account_type' => 'Kas Tunai (Laci)',
                    ':adj_type'     => 'Kalibrasi Saldo',
                    ':amount'       => $diffDrawer,
                    ':notes'        => $noteWithDiff,
                    ':created_by'   => $currentUser['username'] ?? 'admin'
                ]);
                $insertedCount++;
            }
        }

        if ($bankTarget !== null) {
            $diffBank = round($bankTarget - $curBank, 2);
            if (abs($diffBank) > 0.001) {
                $noteWithDiff = $baseNote . " (Penyesuaian bank dari Rp " . number_format($curBank, 0, ',', '.') . " ke Rp " . number_format($bankTarget, 0, ',', '.') . ")";
                $insStmt->execute([
                    ':adj_date'     => $adjustmentDate,
                    ':account_type' => 'Transfer Bank',
                    ':adj_type'     => 'Kalibrasi Saldo',
                    ':amount'       => $diffBank,
                    ':notes'        => $noteWithDiff,
                    ':created_by'   => $currentUser['username'] ?? 'admin'
                ]);
                $insertedCount++;
            }
        }

        $finalDrawer = $drawerTarget !== null ? $drawerTarget : $curDrawer;
        $finalBank   = $bankTarget !== null ? $bankTarget : $curBank;

        jsonSuccess([
            'message'       => $insertedCount > 0 ? 'Saldo uang kas berhasil dikalibrasi dan disinkronkan' : 'Saldo kas sudah sama dengan target, tidak ada selisih.',
            'updatedCount'  => $insertedCount,
            'drawerBalance' => $finalDrawer,
            'bankBalance'   => $finalBank,
            'totalLiquid'   => $finalDrawer + $finalBank
        ]);
        break;

    case 'deletecashadjustment':
        if ($method !== 'POST') jsonError('Method POST required', 405);
        $currentUser = requireAuth($pdo, 'admin');
        $id = (int)($input['id'] ?? 0);
        if ($id <= 0) jsonError('ID penyesuaian kas tidak valid');

        $stmt = $pdo->prepare("DELETE FROM cash_adjustments WHERE id = :id");
        $stmt->execute([':id' => $id]);
        jsonSuccess(['message' => 'Catatan penyesuaian kas berhasil dihapus']);
        break;

    case 'resettransactions':
        if ($method !== 'POST') jsonError('Method POST required', 405);
        $currentUser = requireAuth($pdo, 'admin');

        $confirm = trim($input['confirm'] ?? '');
        if ($confirm !== 'RESET') {
            jsonError('Ketik "RESET" dengan huruf kapital untuk mengonfirmasi pembersihan transaksi.', 400);
        }

        $resetStock = !empty($input['resetStock']);
        $defaultStock = isset($input['defaultStock']) ? max(0, (int)$input['defaultStock']) : 50;
        $resetExpenses = !empty($input['resetExpenses']);

        try {
            // 1. Delete all order items & orders
            $pdo->exec("DELETE FROM order_items");
            $pdo->exec("DELETE FROM orders");

            // Reset auto-increment safely
            try {
                $pdo->exec("ALTER TABLE order_items AUTO_INCREMENT = 1");
                $pdo->exec("ALTER TABLE orders AUTO_INCREMENT = 1");
            } catch (Exception $e) {
                // Ignore if host restricts ALTER TABLE
            }

            // 2. Optional: reset product stock
            if ($resetStock) {
                $stmt = $pdo->prepare("UPDATE products SET stock = ? WHERE status != 'Inactive'");
                $stmt->execute([$defaultStock]);
            }

            // 3. Optional: reset expenses
            if ($resetExpenses) {
                $pdo->exec("DELETE FROM expenses");
                try {
                    $pdo->exec("ALTER TABLE expenses AUTO_INCREMENT = 1");
                } catch (Exception $e) {}
            }

            jsonSuccess([
                'message'       => 'Seluruh data riwayat transaksi berhasil dibersihkan! Database siap digunakan untuk operasional baru.',
                'resetStock'    => $resetStock,
                'resetExpenses' => $resetExpenses
            ]);
        } catch (Exception $e) {
            jsonError('Gagal mereset transaksi: ' . $e->getMessage(), 500);
        }
        break;

    // ---------------------------------------------------------
    // 16. COMPREHENSIVE REPORTS & FINANCIAL STATEMENT (P&L)
    // ---------------------------------------------------------
    case 'getreports':
        $currentUser = requireAuth($pdo);

        $startDate = trim($_GET['startDate'] ?? '') ?: date('Y-m-01');
        $endDate   = trim($_GET['endDate'] ?? '') ?: date('Y-m-d');

        if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $startDate)) $startDate = date('Y-m-01');
        if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $endDate)) $endDate = date('Y-m-d');
        if ($startDate > $endDate) {
            $t = $startDate; $startDate = $endDate; $endDate = $t;
        }

        $startDateTime = $startDate . ' 00:00:00';
        $endDateTime   = $endDate . ' 23:59:59';

        // 1. Sales & Orders Summary
        $salesStmt = $pdo->prepare("
            SELECT 
                COUNT(*) as totalOrders,
                COUNT(CASE WHEN status != 'Cancelled' THEN 1 END) as completedOrders,
                COUNT(CASE WHEN status = 'Cancelled' THEN 1 END) as cancelledOrders,
                COUNT(CASE WHEN status = 'Pending' THEN 1 END) as pendingOrders,
                COALESCE(SUM(CASE WHEN status != 'Cancelled' THEN total ELSE 0 END), 0) as netSales,
                COALESCE(SUM(CASE WHEN status != 'Cancelled' AND payment_method = 'QRIS' THEN total ELSE 0 END), 0) as qrisSales,
                COALESCE(SUM(CASE WHEN status != 'Cancelled' AND payment_method = 'Tunai' THEN total ELSE 0 END), 0) as cashSales,
                COUNT(CASE WHEN status != 'Cancelled' AND payment_method = 'QRIS' THEN 1 END) as qrisCount,
                COUNT(CASE WHEN status != 'Cancelled' AND payment_method = 'Tunai' THEN 1 END) as cashCount
            FROM orders
            WHERE created_at BETWEEN :start_dt AND :end_dt
        ");
        $salesStmt->execute([':start_dt' => $startDateTime, ':end_dt' => $endDateTime]);
        $salesSummary = $salesStmt->fetch();

        // 2. COGS (HPP) of sold items
        $cogsStmt = $pdo->prepare("
            SELECT COALESCE(SUM(oi.qty * COALESCE(p.cogs, 0)), 0) as totalCogs
            FROM order_items oi
            JOIN orders o ON oi.order_id = o.id
            LEFT JOIN products p ON oi.product_id = p.id
            WHERE o.created_at BETWEEN :start_dt AND :end_dt AND o.status != 'Cancelled'
        ");
        $cogsStmt->execute([':start_dt' => $startDateTime, ':end_dt' => $endDateTime]);
        $totalCogs = (float)$cogsStmt->fetchColumn();

        // 3. Operating Expenses
        $expStmt = $pdo->prepare("
            SELECT 
                COALESCE(SUM(amount), 0) as totalExpenses,
                COUNT(*) as expenseCount
            FROM expenses
            WHERE expense_date BETWEEN :start_date AND :end_date
        ");
        $expStmt->execute([':start_date' => $startDate, ':end_date' => $endDate]);
        $expSummary = $expStmt->fetch();
        $totalExpenses = (float)$expSummary['totalExpenses'];

        // Expenses breakdown by Category
        $catExpStmt = $pdo->prepare("
            SELECT category, COALESCE(SUM(amount), 0) as amount, COUNT(*) as count
            FROM expenses
            WHERE expense_date BETWEEN :start_date AND :end_date
            GROUP BY category
            ORDER BY amount DESC
        ");
        $catExpStmt->execute([':start_date' => $startDate, ':end_date' => $endDate]);
        $rawCatExpenses = $catExpStmt->fetchAll();
        $expensesByCategory = array_map(function($c) {
            return [
                'category' => (string)$c['category'],
                'amount'   => (float)$c['amount'],
                'count'    => (int)$c['count']
            ];
        }, $rawCatExpenses);

        // 4. Product Sales Performance
        $itemStmt = $pdo->prepare("
            SELECT 
                oi.product_id as productId,
                oi.product_name as productName,
                oi.category,
                COALESCE(p.cogs, 0) as cogsPerUnit,
                SUM(oi.qty) as qtySold,
                COALESCE(SUM(oi.subtotal), 0) as totalSales,
                COALESCE(SUM(oi.qty * COALESCE(p.cogs, 0)), 0) as totalCogs
            FROM order_items oi
            JOIN orders o ON oi.order_id = o.id
            LEFT JOIN products p ON oi.product_id = p.id
            WHERE o.created_at BETWEEN :start_dt AND :end_dt AND o.status != 'Cancelled'
            GROUP BY oi.product_id, oi.product_name, oi.category, p.cogs
            ORDER BY totalSales DESC
        ");
        $itemStmt->execute([':start_dt' => $startDateTime, ':end_dt' => $endDateTime]);
        $rawItemSales = $itemStmt->fetchAll();

        $itemSales = array_map(function($row) {
            $sales = (float)$row['totalSales'];
            $cogs  = (float)$row['totalCogs'];
            $gross = $sales - $cogs;
            $marginPct = $sales > 0 ? round(($gross / $sales) * 100, 1) : 0;
            return [
                'productId'   => (string)$row['productId'],
                'productName' => (string)$row['productName'],
                'category'    => (string)$row['category'],
                'cogsPerUnit' => (float)$row['cogsPerUnit'],
                'qtySold'     => (int)$row['qtySold'],
                'totalSales'  => $sales,
                'totalCogs'   => $cogs,
                'grossProfit' => $gross,
                'marginPct'   => $marginPct
            ];
        }, $rawItemSales);

        // 5. Daily Trend
        $trendStmt = $pdo->prepare("
            SELECT 
                DATE(created_at) as orderDate,
                COALESCE(SUM(CASE WHEN status != 'Cancelled' THEN total ELSE 0 END), 0) as dailySales,
                COUNT(CASE WHEN status != 'Cancelled' THEN 1 END) as dailyOrders
            FROM orders
            WHERE created_at BETWEEN :start_dt AND :end_dt
            GROUP BY DATE(created_at)
            ORDER BY orderDate ASC
        ");
        $trendStmt->execute([':start_dt' => $startDateTime, ':end_dt' => $endDateTime]);
        $dailyTrend = array_map(function($t) {
            return [
                'date'   => (string)$t['orderDate'],
                'sales'  => (float)$t['dailySales'],
                'orders' => (int)$t['dailyOrders']
            ];
        }, $trendStmt->fetchAll());

        // 6. Calculations
        $netSales = (float)$salesSummary['netSales'];
        $grossProfit = $netSales - $totalCogs;
        $grossMarginPct = $netSales > 0 ? round(($grossProfit / $netSales) * 100, 1) : 0;
        $netProfit = $grossProfit - $totalExpenses;
        $netMarginPct = $netSales > 0 ? round(($netProfit / $netSales) * 100, 1) : 0;

        // 7. Debts and Repayments in Report Period
        $periodPaymentsStmt = $pdo->prepare("
            SELECT 
                dp.id, dp.debt_id, dp.payment_no, dp.payment_date, 
                CAST(dp.amount AS DECIMAL(14,2)) as amount, 
                dp.payment_method, dp.notes,
                d.creditor_name, d.debt_no
            FROM debt_payments dp
            JOIN debts d ON dp.debt_id = d.id
            WHERE dp.payment_date BETWEEN :start_date AND :end_date
            ORDER BY dp.payment_date DESC, dp.id DESC
        ");
        $periodPaymentsStmt->execute([':start_date' => $startDate, ':end_date' => $endDate]);
        $rawPeriodPayments = $periodPaymentsStmt->fetchAll();
        $periodPaymentsTotal = 0;
        $periodPayments = array_map(function($p) use (&$periodPaymentsTotal) {
            $amt = (float)$p['amount'];
            $periodPaymentsTotal += $amt;
            return [
                'id'            => (int)$p['id'],
                'debtId'        => (int)$p['debt_id'],
                'debtNo'        => (string)$p['debt_no'],
                'creditorName'  => (string)$p['creditor_name'],
                'paymentNo'     => (string)$p['payment_no'],
                'paymentDate'   => (string)$p['payment_date'],
                'amount'        => $amt,
                'paymentMethod' => (string)$p['payment_method'],
                'notes'         => (string)($p['notes'] ?? '')
            ];
        }, $rawPeriodPayments);

        // Overall debts snapshot
        $allDebtsStmt = $pdo->query("
            SELECT 
                d.id, d.debt_no, d.creditor_name, 
                CAST(d.loan_amount AS DECIMAL(14,2)) as loan_amount, 
                d.loan_date, d.due_date, d.status,
                COALESCE(SUM(dp.amount), 0) as total_paid,
                MAX(dp.payment_date) as last_payment_date
            FROM debts d
            LEFT JOIN debt_payments dp ON d.id = dp.debt_id
            GROUP BY d.id
            ORDER BY d.loan_date ASC
        ");
        $totalAllLoan = 0;
        $totalAllPaid = 0;
        $debtsList = array_map(function($d) use (&$totalAllLoan, &$totalAllPaid) {
            $loan = (float)$d['loan_amount'];
            $paid = (float)$d['total_paid'];
            $rem  = max(0, $loan - $paid);
            $totalAllLoan += $loan;
            $totalAllPaid += $paid;
            return [
                'id'              => (int)$d['id'],
                'debtNo'          => (string)$d['debt_no'],
                'creditorName'    => (string)$d['creditor_name'],
                'loanAmount'      => $loan,
                'loanDate'        => (string)$d['loan_date'],
                'dueDate'         => (string)($d['due_date'] ?? ''),
                'status'          => (string)$d['status'],
                'totalPaid'       => $paid,
                'remainingBalance'=> $rem,
                'progressPct'     => $loan > 0 ? round(($paid / $loan) * 100, 1) : 0,
                'lastPaymentDate' => (string)($d['last_payment_date'] ?? '')
            ];
        }, $allDebtsStmt->fetchAll());

        $freeCashflow = $netProfit - $periodPaymentsTotal;

        // 8. Period Cash Flow & Real-Time Cash Position
        $periodExpFlowStmt = $pdo->prepare("
            SELECT 
                COALESCE(SUM(CASE WHEN category IN ('Setor Kas ke Bank', 'Transfer Kas ke Bank') THEN amount ELSE 0 END), 0) as cashToBank,
                COALESCE(SUM(CASE WHEN payment_source = 'Kas Tunai (Laci)' AND category NOT IN ('Setor Kas ke Bank', 'Transfer Kas ke Bank') THEN amount ELSE 0 END), 0) as cashExpense,
                COALESCE(SUM(CASE WHEN payment_source = 'Transfer Bank' AND category NOT IN ('Setor Kas ke Bank', 'Transfer Kas ke Bank') THEN amount ELSE 0 END), 0) as bankExpense
            FROM expenses
            WHERE expense_date BETWEEN :start_date AND :end_date
        ");
        $periodExpFlowStmt->execute([':start_date' => $startDate, ':end_date' => $endDate]);
        $periodExpFlow = $periodExpFlowStmt->fetch();

        $periodDebtFlowStmt = $pdo->prepare("
            SELECT 
                COALESCE(SUM(CASE WHEN payment_method IN ('Kas Kafe / Tunai', 'Kas Tunai') THEN amount ELSE 0 END), 0) as cashDebtPaid,
                COALESCE(SUM(CASE WHEN payment_method NOT IN ('Kas Kafe / Tunai', 'Kas Tunai') THEN amount ELSE 0 END), 0) as bankDebtPaid
            FROM debt_payments
            WHERE payment_date BETWEEN :start_date AND :end_date
        ");
        $periodDebtFlowStmt->execute([':start_date' => $startDate, ':end_date' => $endDate]);
        $periodDebtFlow = $periodDebtFlowStmt->fetch();

        $periodDebtDisbursedStmt = $pdo->prepare("
            SELECT 
                COALESCE(SUM(CASE WHEN deposit_account = 'Kas Tunai (Laci)' THEN loan_amount ELSE 0 END), 0) as cashLoanReceived,
                COALESCE(SUM(CASE WHEN deposit_account != 'Kas Tunai (Laci)' OR deposit_account IS NULL THEN loan_amount ELSE 0 END), 0) as bankLoanReceived
            FROM debts
            WHERE loan_date BETWEEN :start_date AND :end_date
        ");
        $periodDebtDisbursedStmt->execute([':start_date' => $startDate, ':end_date' => $endDate]);
        $pLoanFlow = $periodDebtDisbursedStmt->fetch();
        $pCashLoan = (float)$pLoanFlow['cashLoanReceived'];
        $pBankLoan = (float)$pLoanFlow['bankLoanReceived'];

        // Period cash adjustments
        $periodAdjStmt = $pdo->prepare("
            SELECT 
                COALESCE(SUM(CASE WHEN account_type = 'Kas Tunai (Laci)' THEN amount ELSE 0 END), 0) as drawerAdj,
                COALESCE(SUM(CASE WHEN account_type = 'Transfer Bank' THEN amount ELSE 0 END), 0) as bankAdj
            FROM cash_adjustments
            WHERE adjustment_date BETWEEN :start_date AND :end_date
        ");
        $periodAdjStmt->execute([':start_date' => $startDate, ':end_date' => $endDate]);
        $pAdjFlow = $periodAdjStmt->fetch();
        $pDrawerAdj = (float)($pAdjFlow['drawerAdj'] ?? 0);
        $pBankAdj   = (float)($pAdjFlow['bankAdj'] ?? 0);

        $pCashIn = (float)$salesSummary['cashSales'];
        $pQrisIn = (float)$salesSummary['qrisSales'];
        $pCashExp = (float)$periodExpFlow['cashExpense'];
        $pBankExp = (float)$periodExpFlow['bankExpense'];
        $pCashToBank = (float)$periodExpFlow['cashToBank'];
        $pCashDebt = (float)$periodDebtFlow['cashDebtPaid'];
        $pBankDebt = (float)$periodDebtFlow['bankDebtPaid'];

        $pDrawerNet = ($pCashIn + $pCashLoan + $pDrawerAdj) - ($pCashExp + $pCashDebt + $pCashToBank);
        $pBankNet = ($pQrisIn + $pBankLoan + $pCashToBank + $pBankAdj) - ($pBankExp + $pBankDebt);

        // Overall real-time balance
        $allDrawerBalance = (float)$pdo->query("
            SELECT 
                (COALESCE((SELECT SUM(total) FROM orders WHERE payment_method = 'Tunai' AND status != 'Cancelled'), 0)
                 + COALESCE((SELECT SUM(loan_amount) FROM debts WHERE deposit_account = 'Kas Tunai (Laci)'), 0)
                 + COALESCE((SELECT SUM(amount) FROM cash_adjustments WHERE account_type = 'Kas Tunai (Laci)'), 0))
                - (COALESCE((SELECT SUM(amount) FROM expenses WHERE payment_source = 'Kas Tunai (Laci)' AND category NOT IN ('Setor Kas ke Bank', 'Transfer Kas ke Bank')), 0)
                 + COALESCE((SELECT SUM(amount) FROM debt_payments WHERE payment_method IN ('Kas Kafe / Tunai', 'Kas Tunai')), 0)
                 + COALESCE((SELECT SUM(amount) FROM expenses WHERE category IN ('Setor Kas ke Bank', 'Transfer Kas ke Bank')), 0))
        ")->fetchColumn();

        $allBankBalance = (float)$pdo->query("
            SELECT 
                (COALESCE((SELECT SUM(total) FROM orders WHERE payment_method = 'QRIS' AND status != 'Cancelled'), 0)
                 + COALESCE((SELECT SUM(loan_amount) FROM debts WHERE deposit_account != 'Kas Tunai (Laci)' OR deposit_account IS NULL), 0)
                 + COALESCE((SELECT SUM(amount) FROM expenses WHERE category IN ('Setor Kas ke Bank', 'Transfer Kas ke Bank')), 0)
                 + COALESCE((SELECT SUM(amount) FROM cash_adjustments WHERE account_type = 'Transfer Bank'), 0))
                - (COALESCE((SELECT SUM(amount) FROM expenses WHERE payment_source = 'Transfer Bank' AND category NOT IN ('Setor Kas ke Bank', 'Transfer Kas ke Bank')), 0)
                 + COALESCE((SELECT SUM(amount) FROM debt_payments WHERE payment_method NOT IN ('Kas Kafe / Tunai', 'Kas Tunai')), 0))
        ")->fetchColumn();

        $cashReport = [
            'drawerCashBalance' => $allDrawerBalance,
            'bankBalance'       => $allBankBalance,
            'totalLiquidCash'   => $allDrawerBalance + $allBankBalance,
            'periodFlow'        => [
                'cashIn'        => $pCashIn,
                'qrisIn'        => $pQrisIn,
                'cashLoan'      => $pCashLoan,
                'bankLoan'      => $pBankLoan,
                'drawerAdj'     => $pDrawerAdj,
                'bankAdj'       => $pBankAdj,
                'totalIn'       => $pCashIn + $pQrisIn + $pCashLoan + $pBankLoan,
                'cashExpense'   => $pCashExp,
                'bankExpense'   => $pBankExp,
                'cashToBank'    => $pCashToBank,
                'cashDebtPaid'  => $pCashDebt,
                'bankDebtPaid'  => $pBankDebt,
                'totalOut'      => $pCashExp + $pBankExp + $pCashDebt + $pBankDebt,
                'drawerNet'     => $pDrawerNet,
                'bankNet'       => $pBankNet,
                'periodNet'     => $pDrawerNet + $pBankNet
            ]
        ];

        // 9. MONTHLY BREAKDOWN (PENJUALAN PER BULAN, PENGELUARAN PER BULAN, & P&L BULANAN)
        // 9A. Monthly Sales Aggregation
        $mSalesOrdersStmt = $pdo->prepare("
            SELECT 
                DATE_FORMAT(created_at, '%Y-%m') as ym,
                COUNT(CASE WHEN status != 'Cancelled' THEN 1 END) as orderCount,
                COUNT(CASE WHEN status = 'Cancelled' THEN 1 END) as cancelledCount,
                COALESCE(SUM(CASE WHEN status != 'Cancelled' THEN total ELSE 0 END), 0) as totalSales,
                COALESCE(SUM(CASE WHEN status != 'Cancelled' AND payment_method = 'Tunai' THEN total ELSE 0 END), 0) as cashSales,
                COUNT(CASE WHEN status != 'Cancelled' AND payment_method = 'Tunai' THEN 1 END) as cashCount,
                COALESCE(SUM(CASE WHEN status != 'Cancelled' AND payment_method = 'QRIS' THEN total ELSE 0 END), 0) as qrisSales,
                COUNT(CASE WHEN status != 'Cancelled' AND payment_method = 'QRIS' THEN 1 END) as qrisCount
            FROM orders
            WHERE created_at BETWEEN :start_dt AND :end_dt
            GROUP BY DATE_FORMAT(created_at, '%Y-%m')
            ORDER BY ym ASC
        ");
        $mSalesOrdersStmt->execute([':start_dt' => $startDateTime, ':end_dt' => $endDateTime]);
        $mSalesByYm = [];
        foreach ($mSalesOrdersStmt->fetchAll() as $r) {
            $mSalesByYm[$r['ym']] = $r;
        }

        $mSalesItemsStmt = $pdo->prepare("
            SELECT 
                DATE_FORMAT(o.created_at, '%Y-%m') as ym,
                COALESCE(SUM(oi.qty), 0) as qtySold,
                COALESCE(SUM(oi.qty * COALESCE(p.cogs, 0)), 0) as totalCogs
            FROM order_items oi
            JOIN orders o ON oi.order_id = o.id
            LEFT JOIN products p ON oi.product_id = p.id
            WHERE o.created_at BETWEEN :start_dt AND :end_dt AND o.status != 'Cancelled'
            GROUP BY DATE_FORMAT(o.created_at, '%Y-%m')
        ");
        $mSalesItemsStmt->execute([':start_dt' => $startDateTime, ':end_dt' => $endDateTime]);
        $mItemsByYm = [];
        foreach ($mSalesItemsStmt->fetchAll() as $r) {
            $mItemsByYm[$r['ym']] = $r;
        }

        $monthlySales = [];
        foreach ($mSalesByYm as $ym => $row) {
            $ordCnt = (int)$row['orderCount'];
            $sales  = (float)$row['totalSales'];
            $cogs   = (float)($mItemsByYm[$ym]['totalCogs'] ?? 0);
            $qty    = (int)($mItemsByYm[$ym]['qtySold'] ?? 0);
            $gross  = $sales - $cogs;
            $monthlySales[] = [
                'month'          => (string)$ym,
                'orderCount'     => $ordCnt,
                'cancelledCount' => (int)$row['cancelledCount'],
                'qtySold'        => $qty,
                'cashSales'      => (float)$row['cashSales'],
                'cashCount'      => (int)$row['cashCount'],
                'qrisSales'      => (float)$row['qrisSales'],
                'qrisCount'      => (int)$row['qrisCount'],
                'totalSales'     => $sales,
                'avgOrderValue'  => $ordCnt > 0 ? round($sales / $ordCnt, 0) : 0,
                'totalCogs'      => $cogs,
                'grossProfit'    => $gross,
                'marginPct'      => $sales > 0 ? round(($gross / $sales) * 100, 1) : 0
            ];
        }

        // 9B. Product Sales Performance Grouped by Month (for month filter in Sales Report)
        $itemByMonthStmt = $pdo->prepare("
            SELECT 
                DATE_FORMAT(o.created_at, '%Y-%m') as ym,
                oi.product_id as productId,
                oi.product_name as productName,
                oi.category,
                COALESCE(p.cogs, 0) as cogsPerUnit,
                SUM(oi.qty) as qtySold,
                COALESCE(SUM(oi.subtotal), 0) as totalSales,
                COALESCE(SUM(oi.qty * COALESCE(p.cogs, 0)), 0) as totalCogs
            FROM order_items oi
            JOIN orders o ON oi.order_id = o.id
            LEFT JOIN products p ON oi.product_id = p.id
            WHERE o.created_at BETWEEN :start_dt AND :end_dt AND o.status != 'Cancelled'
            GROUP BY DATE_FORMAT(o.created_at, '%Y-%m'), oi.product_id, oi.product_name, oi.category, p.cogs
            ORDER BY ym DESC, totalSales DESC
        ");
        $itemByMonthStmt->execute([':start_dt' => $startDateTime, ':end_dt' => $endDateTime]);
        $itemSalesByMonth = array_map(function($row) {
            $sales = (float)$row['totalSales'];
            $cogs  = (float)$row['totalCogs'];
            $gross = $sales - $cogs;
            return [
                'month'       => (string)$row['ym'],
                'productId'   => (string)$row['productId'],
                'productName' => (string)$row['productName'],
                'category'    => (string)$row['category'],
                'cogsPerUnit' => (float)$row['cogsPerUnit'],
                'qtySold'     => (int)$row['qtySold'],
                'totalSales'  => $sales,
                'totalCogs'   => $cogs,
                'grossProfit' => $gross,
                'marginPct'   => $sales > 0 ? round(($gross / $sales) * 100, 1) : 0
            ];
        }, $itemByMonthStmt->fetchAll());

        // 9C. Sales Orders List for Drill-Down in Sales Report
        $salesOrdersStmt = $pdo->prepare("
            SELECT 
                o.id,
                o.invoice_no as invoiceNo,
                DATE_FORMAT(o.created_at, '%Y-%m') as ym,
                o.created_at as orderDate,
                o.customer_name as customerName,
                o.payment_method as paymentMethod,
                o.status,
                o.total,
                COALESCE(SUM(oi.qty), 0) as itemCount,
                GROUP_CONCAT(CONCAT(oi.product_name, ' x', oi.qty) SEPARATOR ', ') as itemsSummary
            FROM orders o
            LEFT JOIN order_items oi ON o.id = oi.order_id
            WHERE o.created_at BETWEEN :start_dt AND :end_dt
            GROUP BY o.id
            ORDER BY o.created_at DESC
            LIMIT 1000
        ");
        $salesOrdersStmt->execute([':start_dt' => $startDateTime, ':end_dt' => $endDateTime]);
        $salesOrders = array_map(function($r) {
            return [
                'id'            => (int)$r['id'],
                'invoiceNo'     => (string)$r['invoiceNo'],
                'month'         => (string)$r['ym'],
                'orderDate'     => (string)$r['orderDate'],
                'customerName'  => (string)($r['customerName'] ?: '-'),
                'paymentMethod' => (string)($r['paymentMethod'] ?: '-'),
                'status'        => (string)($r['status'] ?: 'Pending'),
                'total'         => (float)$r['total'],
                'itemCount'     => (int)$r['itemCount'],
                'itemsSummary'  => (string)($r['itemsSummary'] ?: '')
            ];
        }, $salesOrdersStmt->fetchAll());

        // 9D. Monthly Expenses Aggregation
        $mExpStmt = $pdo->prepare("
            SELECT 
                DATE_FORMAT(expense_date, '%Y-%m') as ym,
                COUNT(*) as expenseCount,
                COALESCE(SUM(amount), 0) as totalAmount,
                COALESCE(SUM(CASE WHEN payment_source = 'Kas Tunai (Laci)' THEN amount ELSE 0 END), 0) as cashSourceAmount,
                COALESCE(SUM(CASE WHEN payment_source = 'Transfer Bank' THEN amount ELSE 0 END), 0) as bankSourceAmount
            FROM expenses
            WHERE expense_date BETWEEN :start_date AND :end_date
            GROUP BY DATE_FORMAT(expense_date, '%Y-%m')
            ORDER BY ym ASC
        ");
        $mExpStmt->execute([':start_date' => $startDate, ':end_date' => $endDate]);
        $mExpByYm = [];
        foreach ($mExpStmt->fetchAll() as $r) {
            $mExpByYm[$r['ym']] = $r;
        }

        // Category breakdown per month
        $mExpCatStmt = $pdo->prepare("
            SELECT 
                DATE_FORMAT(expense_date, '%Y-%m') as ym,
                category,
                COUNT(*) as count,
                COALESCE(SUM(amount), 0) as amount
            FROM expenses
            WHERE expense_date BETWEEN :start_date AND :end_date
            GROUP BY DATE_FORMAT(expense_date, '%Y-%m'), category
            ORDER BY ym ASC, amount DESC
        ");
        $mExpCatStmt->execute([':start_date' => $startDate, ':end_date' => $endDate]);
        $mExpCatsByYm = [];
        foreach ($mExpCatStmt->fetchAll() as $r) {
            $mExpCatsByYm[$r['ym']][] = [
                'category' => (string)$r['category'],
                'count'    => (int)$r['count'],
                'amount'   => (float)$r['amount']
            ];
        }

        $monthlyExpenses = [];
        foreach ($mExpByYm as $ym => $row) {
            $amt = (float)$row['totalAmount'];
            $monthlyExpenses[] = [
                'month'            => (string)$ym,
                'expenseCount'     => (int)$row['expenseCount'],
                'cashSourceAmount' => (float)$row['cashSourceAmount'],
                'bankSourceAmount' => (float)$row['bankSourceAmount'],
                'totalAmount'      => $amt,
                'sharePct'         => $totalExpenses > 0 ? round(($amt / $totalExpenses) * 100, 1) : 0,
                'categories'       => $mExpCatsByYm[$ym] ?? []
            ];
        }

        // 9E. Detailed Expense Records in Period (for drill-down in Expenses Report)
        $expRecStmt = $pdo->prepare("
            SELECT 
                id,
                DATE_FORMAT(expense_date, '%Y-%m') as ym,
                expense_date as expenseDate,
                category,
                title,
                payment_source as paymentSource,
                CAST(amount AS DECIMAL(14,2)) as amount,
                notes
            FROM expenses
            WHERE expense_date BETWEEN :start_date AND :end_date
            ORDER BY expense_date DESC, id DESC
            LIMIT 1000
        ");
        $expRecStmt->execute([':start_date' => $startDate, ':end_date' => $endDate]);
        $expenseRecords = array_map(function($r) {
            return [
                'id'            => (int)$r['id'],
                'month'         => (string)$r['ym'],
                'expenseDate'   => (string)$r['expenseDate'],
                'category'      => (string)($r['category'] ?: 'Operasional'),
                'title'         => (string)($r['title'] ?: '-'),
                'paymentSource' => (string)($r['paymentSource'] ?: 'Kas Tunai (Laci)'),
                'amount'        => (float)$r['amount'],
                'notes'         => (string)($r['notes'] ?? '')
            ];
        }, $expRecStmt->fetchAll());

        // 9F. Combined Monthly P&L Summary
        $allMonthsMap = [];
        foreach ($monthlySales as $ms) {
            $allMonthsMap[$ms['month']] = [
                'month'        => $ms['month'],
                'orderCount'   => $ms['orderCount'],
                'sales'        => $ms['totalSales'],
                'cogs'         => $ms['totalCogs'],
                'grossProfit'  => $ms['grossProfit'],
                'expenseCount' => 0,
                'expenses'     => 0.0,
                'netProfit'    => $ms['grossProfit']
            ];
        }
        foreach ($monthlyExpenses as $me) {
            $ym = $me['month'];
            if (!isset($allMonthsMap[$ym])) {
                $allMonthsMap[$ym] = [
                    'month'        => $ym,
                    'orderCount'   => 0,
                    'sales'        => 0.0,
                    'cogs'         => 0.0,
                    'grossProfit'  => 0.0,
                    'expenseCount' => 0,
                    'expenses'     => 0.0,
                    'netProfit'    => 0.0
                ];
            }
            $allMonthsMap[$ym]['expenseCount'] = $me['expenseCount'];
            $allMonthsMap[$ym]['expenses']     = $me['totalAmount'];
            $allMonthsMap[$ym]['netProfit']    = $allMonthsMap[$ym]['grossProfit'] - $me['totalAmount'];
        }
        ksort($allMonthsMap);
        $monthlyPL = array_values($allMonthsMap);

        // 9G. Top Customers (Overall Period & Grouped By Month)
        $topCustStmt = $pdo->prepare("
            SELECT 
                MAX(TRIM(COALESCE(NULLIF(o.customer_name, ''), '-'))) as customerName,
                MAX(CASE WHEN o.customer_phone IS NOT NULL AND o.customer_phone != '' AND o.customer_phone != '-' THEN o.customer_phone ELSE '' END) as customerPhone,
                COUNT(DISTINCT o.id) as orderCount,
                COALESCE(SUM(oi_agg.qty_sum), 0) as totalQty,
                COALESCE(SUM(o.total), 0) as totalSpent,
                MAX(o.created_at) as lastOrderDate
            FROM orders o
            LEFT JOIN (
                SELECT order_id, SUM(qty) as qty_sum
                FROM order_items
                GROUP BY order_id
            ) oi_agg ON o.id = oi_agg.order_id
            WHERE o.created_at BETWEEN :start_dt AND :end_dt AND o.status != 'Cancelled'
            GROUP BY LOWER(TRIM(COALESCE(NULLIF(o.customer_name, ''), '-')))
            ORDER BY totalQty DESC, totalSpent DESC, orderCount DESC
            LIMIT 100
        ");
        $topCustStmt->execute([':start_dt' => $startDateTime, ':end_dt' => $endDateTime]);
        $isAnonCustomer = function($name) {
            $n = strtolower(trim((string)$name));
            return ($n === '' || $n === '-' || $n === 'walk-in kasir' || $n === 'walk-in' || $n === 'walkin' || $n === 'guest' || $n === 'pelanggan');
        };
        $topCustomers = array_map(function($r) use ($isAnonCustomer) {
            $name = (string)$r['customerName'];
            return [
                'customerName'  => $name,
                'customerPhone' => (string)($r['customerPhone'] ?? ''),
                'orderCount'    => (int)$r['orderCount'],
                'totalQty'      => (int)$r['totalQty'],
                'totalSpent'    => (float)$r['totalSpent'],
                'lastOrderDate' => (string)($r['lastOrderDate'] ?? ''),
                'isAnonymous'   => $isAnonCustomer($name)
            ];
        }, $topCustStmt->fetchAll());

        $topCustByMonthStmt = $pdo->prepare("
            SELECT 
                DATE_FORMAT(o.created_at, '%Y-%m') as ym,
                MAX(TRIM(COALESCE(NULLIF(o.customer_name, ''), '-'))) as customerName,
                MAX(CASE WHEN o.customer_phone IS NOT NULL AND o.customer_phone != '' AND o.customer_phone != '-' THEN o.customer_phone ELSE '' END) as customerPhone,
                COUNT(DISTINCT o.id) as orderCount,
                COALESCE(SUM(oi_agg.qty_sum), 0) as totalQty,
                COALESCE(SUM(o.total), 0) as totalSpent,
                MAX(o.created_at) as lastOrderDate
            FROM orders o
            LEFT JOIN (
                SELECT order_id, SUM(qty) as qty_sum
                FROM order_items
                GROUP BY order_id
            ) oi_agg ON o.id = oi_agg.order_id
            WHERE o.created_at BETWEEN :start_dt AND :end_dt AND o.status != 'Cancelled'
            GROUP BY DATE_FORMAT(o.created_at, '%Y-%m'), LOWER(TRIM(COALESCE(NULLIF(o.customer_name, ''), '-')))
            ORDER BY ym DESC, totalQty DESC, totalSpent DESC, orderCount DESC
        ");
        $topCustByMonthStmt->execute([':start_dt' => $startDateTime, ':end_dt' => $endDateTime]);
        $topCustomersByMonth = array_map(function($r) use ($isAnonCustomer) {
            $name = (string)$r['customerName'];
            return [
                'month'         => (string)$r['ym'],
                'customerName'  => $name,
                'customerPhone' => (string)($r['customerPhone'] ?? ''),
                'orderCount'    => (int)$r['orderCount'],
                'totalQty'      => (int)$r['totalQty'],
                'totalSpent'    => (float)$r['totalSpent'],
                'lastOrderDate' => (string)($r['lastOrderDate'] ?? ''),
                'isAnonymous'   => $isAnonCustomer($name)
            ];
        }, $topCustByMonthStmt->fetchAll());

        jsonSuccess([
            'period' => [
                'startDate' => $startDate,
                'endDate'   => $endDate
            ],
            'financialSummary' => [
                'netSales'            => $netSales,
                'totalCogs'           => $totalCogs,
                'grossProfit'         => $grossProfit,
                'grossMarginPct'      => $grossMarginPct,
                'totalExpenses'       => $totalExpenses,
                'netProfit'           => $netProfit,
                'netMarginPct'        => $netMarginPct,
                'periodPaymentsTotal' => $periodPaymentsTotal,
                'freeCashflow'        => $freeCashflow,
                'totalOrders'         => (int)$salesSummary['totalOrders'],
                'completedOrders'     => (int)$salesSummary['completedOrders'],
                'cancelledOrders'     => (int)$salesSummary['cancelledOrders'],
                'pendingOrders'       => (int)$salesSummary['pendingOrders']
            ],
            'debtReport' => [
                'totalLoan'           => $totalAllLoan,
                'totalPaid'           => $totalAllPaid,
                'remainingBalance'    => max(0, $totalAllLoan - $totalAllPaid),
                'progressPct'         => $totalAllLoan > 0 ? round(($totalAllPaid / $totalAllLoan) * 100, 1) : 0,
                'periodPaymentsTotal' => $periodPaymentsTotal,
                'freeCashflow'        => $freeCashflow,
                'debtsList'           => $debtsList,
                'periodPayments'      => $periodPayments
            ],
            'cashReport' => $cashReport,
            'paymentMethods' => [
                'qrisSales'  => (float)$salesSummary['qrisSales'],
                'cashSales'  => (float)$salesSummary['cashSales'],
                'qrisCount'  => (int)$salesSummary['qrisCount'],
                'cashCount'  => (int)$salesSummary['cashCount']
            ],
            'expensesByCategory'  => $expensesByCategory,
            'itemSales'           => $itemSales,
            'itemSalesByMonth'    => $itemSalesByMonth,
            'salesOrders'         => $salesOrders,
            'dailyTrend'          => $dailyTrend,
            'monthlySales'        => $monthlySales,
            'monthlyExpenses'     => $monthlyExpenses,
            'expenseRecords'      => $expenseRecords,
            'monthlyPL'           => $monthlyPL,
            'topCustomers'        => $topCustomers,
            'topCustomersByMonth' => $topCustomersByMonth
        ]);
        break;

    // ---------------------------------------------------------
    // 17. IMPORT HISTORICAL SALES FROM GOOGLE SPREADSHEET
    // ---------------------------------------------------------
    case 'importspreadsheetsales':
        if ($method !== 'POST') jsonError('Method POST required', 405);
        $currentUser = requireAuth($pdo, 'admin');

        $defaultUrl = 'https://script.google.com/macros/s/AKfycbw2uB1SnBD5T-IXMb25qCMtnFLFUBkYtBKWr4I_hlSC6ez5r-2D00hmIFuA2eZ0f19cgg/exec';
        $scriptUrl = trim($input['scriptUrl'] ?? '') ?: $defaultUrl;

        $targetUrl = $scriptUrl . (strpos($scriptUrl, '?') === false ? '?' : '&') . 'action=admindata&limit=1000';

        $ch = curl_init();
        curl_setopt($ch, CURLOPT_URL, $targetUrl);
        curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
        curl_setopt($ch, CURLOPT_FOLLOWLOCATION, true);
        curl_setopt($ch, CURLOPT_TIMEOUT, 30);
        curl_setopt($ch, CURLOPT_SSL_VERIFYPEER, false);
        $resp = curl_exec($ch);
        $httpCode = curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $curlErr = curl_error($ch);
        curl_close($ch);

        if ($httpCode !== 200 || empty($resp)) {
            jsonError("Gagal mengambil data dari Spreadsheet (HTTP $httpCode): " . ($curlErr ?: 'Koneksi timeout'), 502);
        }

        $sheetData = json_decode($resp, true);
        if (!isset($sheetData['orders']) || !is_array($sheetData['orders'])) {
            jsonError("Format data Spreadsheet tidak valid atau sheet 'Penjualan' tidak memiliki transaksi", 422);
        }

        $rawOrders = $sheetData['orders'];

        // Map product names to ID & category
        $pStmt = $pdo->query("SELECT id, name, category, price, cogs FROM products");
        $productMap = [];
        while ($row = $pStmt->fetch()) {
            $norm = strtolower(trim($row['name']));
            $productMap[$norm] = $row;
        }

        $checkStmt = $pdo->prepare("SELECT id FROM orders WHERE invoice_no = ?");
        $orderInsertStmt = $pdo->prepare("
            INSERT INTO orders (
                invoice_no, transaction_id, customer_name, customer_phone,
                payment_method, status, notes, discount, admin_fee,
                packaging_cost, other_expense, total, created_at, updated_at
            ) VALUES (
                :invoice_no, :transaction_id, :customer_name, :customer_phone,
                :payment_method, :status, :notes, :discount, :admin_fee,
                :packaging_cost, :other_expense, :total, :created_at, :updated_at
            )
        ");
        $itemInsertStmt = $pdo->prepare("
            INSERT INTO order_items (
                order_id, invoice_no, product_id, product_name, category,
                base_price, unit_price, qty, options_text, item_note, subtotal
            ) VALUES (
                :order_id, :invoice_no, :product_id, :product_name, :category,
                :base_price, :unit_price, :qty, :options_text, :item_note, :subtotal
            )
        ");

        $inserted = 0;
        $skipped = 0;

        foreach ($rawOrders as $o) {
            $inv = trim($o['invoiceNo'] ?? '');
            if (empty($inv)) continue;

            $checkStmt->execute([$inv]);
            if ($checkStmt->fetchColumn()) {
                $skipped++;
                continue;
            }

            $rawDate = $o['date'] ?? '';
            $createdAt = date('Y-m-d H:i:s');
            if (!empty($rawDate)) {
                $ts = strtotime($rawDate);
                if ($ts !== false) $createdAt = date('Y-m-d H:i:s', $ts);
            }

            $txId     = trim($o['transactionId'] ?? '') ?: ('TX-' . $inv);
            $custName = trim($o['customerName'] ?? '-') ?: '-';
            $custPhone= trim($o['customerPhone'] ?? '-') ?: '-';
            $payMethod= trim($o['paymentMethod'] ?? 'QRIS') ?: 'QRIS';
            $status   = trim($o['status'] ?? 'Completed') ?: 'Completed';
            $notes    = trim($o['notes'] ?? '');
            $discount = (float)($o['discount'] ?? 0);
            $total    = (float)($o['netSales'] ?? $o['grossSales'] ?? $o['total'] ?? 0);

            try {
                $pdo->beginTransaction();
                $orderInsertStmt->execute([
                    ':invoice_no'     => $inv,
                    ':transaction_id' => $txId,
                    ':customer_name'  => $custName,
                    ':customer_phone' => $custPhone,
                    ':payment_method' => $payMethod,
                    ':status'         => $status,
                    ':notes'          => $notes,
                    ':discount'       => $discount,
                    ':admin_fee'      => 0,
                    ':packaging_cost' => 0,
                    ':other_expense'  => 0,
                    ':total'          => $total,
                    ':created_at'     => $createdAt,
                    ':updated_at'     => $createdAt
                ]);

                $orderId = (int)$pdo->lastInsertId();

                $items = $o['items'] ?? [];
                foreach ($items as $it) {
                    $itemName = trim($it['name'] ?? $it['productName'] ?? 'Menu');
                    $norm = strtolower($itemName);

                    $productId = null;
                    $category  = 'Menu';
                    if (isset($productMap[$norm])) {
                        $productId = $productMap[$norm]['id'];
                        $category  = $productMap[$norm]['category'];
                    }

                    $qty       = max(1, (int)($it['qty'] ?? 1));
                    $unitPrice = (float)($it['unitPrice'] ?? $it['price'] ?? 0);
                    $subtotal  = (float)($it['subtotal'] ?? ($unitPrice * $qty));

                    $itemInsertStmt->execute([
                        ':order_id'     => $orderId,
                        ':invoice_no'   => $inv,
                        ':product_id'   => $productId,
                        ':product_name' => $itemName,
                        ':category'     => $category,
                        ':base_price'   => $unitPrice,
                        ':unit_price'   => $unitPrice,
                        ':qty'          => $qty,
                        ':options_text' => trim($it['optionsText'] ?? ''),
                        ':item_note'    => trim($it['itemNote'] ?? ''),
                        ':subtotal'     => $subtotal
                    ]);
                }

                $pdo->commit();
                $inserted++;
            } catch (Exception $e) {
                $pdo->rollBack();
            }
        }

        $totalDbOrders = (int)$pdo->query("SELECT COUNT(*) FROM orders")->fetchColumn();

        jsonSuccess([
            'message'       => "Sinkronisasi selesai: $inserted pesanan baru dimasukkan, $skipped pesanan dilewati (sudah ada).",
            'inserted'      => $inserted,
            'skipped'       => $skipped,
            'totalInDb'     => $totalDbOrders
        ]);
        break;

    // ---------------------------------------------------------
    // 18. IMPORT SPREADSHEET EXPENSES & LINK RAW MATERIALS
    // ---------------------------------------------------------
    case 'importspreadsheetexpenses':
        if ($method !== 'POST') jsonError('Method POST required', 405);
        $currentUser = requireAuth($pdo, 'admin');

        require_once __DIR__ . '/import_spreadsheet_expenses.php';
        $result = runImportSpreadsheetExpenses($pdo);
        jsonSuccess($result);
        break;

    default:
        jsonError("Aksi '$action' tidak dikenali", 404);
        break;
}

