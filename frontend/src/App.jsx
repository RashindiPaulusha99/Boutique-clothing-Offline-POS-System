import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import {
  ArrowDownToLine,
  ArrowLeftRight,
  AlertTriangle,
  Barcode,
  Check,
  ChevronDown,
  CircleDollarSign,
  Clock3,
  CreditCard,
  History,
  LayoutDashboard,
  LogOut,
  LockKeyhole,
  Minus,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Shirt,
  ShoppingBag,
  ShoppingCart,
  Trash2,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { db, makeId, seedCatalog } from './db';
import { checkServerConnection, enqueue, syncPending } from './sync';
import { calculateBogoDiscount, calculateTotals } from './pricing';
import { filterCatalog, findScannedVariant } from './catalogSearch';
import { buildReceiptHistory, searchReceiptHistory } from './receiptHistory';
import { createLocalReturn, createLocalSale } from './transactions';

const CURRENCY = import.meta.env.VITE_CURRENCY || 'USD';
const localApiUrl = ['localhost', '127.0.0.1'].includes(window.location.hostname)
  ? 'http://localhost:8080'
  : '';
const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? localApiUrl;
const AUTH_STORAGE_KEY = 'boutique-demo-user';
const DEMO_USERNAME = 'cashier';
const DEMO_PASSWORD = 'Boutique123';
const currencySymbol =
  new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: CURRENCY,
  })
    .formatToParts(0)
    .find((part) => part.type === 'currency')?.value || CURRENCY;
const money = (cents) =>
  new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: CURRENCY,
  }).format((cents || 0) / 100);
const terminalId =
  localStorage.getItem('darimac-terminal-id') ||
  (() => {
    const id = crypto.randomUUID();
    localStorage.setItem('darimac-terminal-id', id);
    return id;
  })();

function useCatalog(storeId) {
  const [items, setItems] = useState([]);
  const reload = useCallback(async () => {
    await seedCatalog();
    const [products, variants, stockRows] = await Promise.all([
      db.products.toArray(),
      db.variants.toArray(),
      db.storeStocks.where('storeId').equals(storeId).toArray(),
    ]);
    const stockByVariant = new Map(stockRows.map((row) => [row.variantId, row.quantity]));
    setItems(
      variants.map((v) => ({
        ...v,
        stock: stockByVariant.get(v.id) ?? 0,
        product: products.find((p) => p.id === v.productId),
      })),
    );
  }, [storeId]);
  useEffect(() => {
    reload();
  }, [reload]);
  return [items, reload];
}

function readSavedUser() {
  try {
    const saved = JSON.parse(localStorage.getItem(AUTH_STORAGE_KEY) || 'null');
    return saved?.username?.toLowerCase() === DEMO_USERNAME ? saved : null;
  } catch {
    return null;
  }
}

function App() {
  const [user, setUser] = useState(readSavedUser);

  const signIn = (username, password) => {
    if (username.trim().toLowerCase() !== DEMO_USERNAME || password !== DEMO_PASSWORD) {
      return false;
    }
    const signedInUser = { username: 'Cashier' };
    localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(signedInUser));
    setUser(signedInUser);
    return true;
  };

  const signOut = () => {
    localStorage.removeItem(AUTH_STORAGE_KEY);
    setUser(null);
  };

  return user ? <POSWorkspace user={user} onLogout={signOut} /> : <LoginPage onLogin={signIn} />;
}

function LoginPage({ onLogin }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');

  const submit = (event) => {
    event.preventDefault();
    if (!onLogin(username, password)) {
      setError('That username or password is not correct.');
      return;
    }
    setError('');
  };

  return (
    <main className="login-page">
      <section className="login-card" aria-labelledby="login-title">
        <div className="login-brand-mark"><ShoppingBag size={22} /></div>
        <div className="eyebrow">BOUTIQUE RETAIL POS</div>
        <h1 id="login-title">Welcome back</h1>
        <p className="login-subtitle">Sign in to continue to your store workspace.</p>
        <form className="login-form" onSubmit={submit}>
          <label htmlFor="login-username">Username</label>
          <input
            id="login-username"
            autoComplete="username"
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            placeholder="Enter username"
            required
          />
          <label htmlFor="login-password">Password</label>
          <div className="login-password-wrap">
            <LockKeyhole size={16} />
            <input
              id="login-password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="Enter password"
              required
            />
          </div>
          {error && <p className="login-error" role="alert">{error}</p>}
          <button className="login-submit" type="submit">Sign in</button>
        </form>
        <div className="demo-credentials">
          <strong>Shared demo login</strong>
          <span>Username: <code>cashier</code></span>
          <span>Password: <code>Boutique123</code></span>
        </div>
        <p className="login-demo-note">Demo access only. This sign-in is stored on this device and does not secure the backend.</p>
      </section>
    </main>
  );
}

function POSWorkspace({ user, onLogout }) {
  const location = useLocation();
  const [activeStoreId, setActiveStoreId] = useState(
    localStorage.getItem('boutique-active-store-id') || 'darimac-demo-store',
  );
  const [stores, setStores] = useState([]);
  const [online, setOnline] = useState(navigator.onLine);
  const [apiAvailable, setApiAvailable] = useState(false);
  const [pending, setPending] = useState(0);
  const [catalog, reloadCatalog] = useCatalog(activeStoreId);
  const [sales, setSales] = useState([]);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('All items');
  const [cart, setCart] = useState([]);
  const [discount, setDiscount] = useState('');
  const [discountKind, setDiscountKind] = useState('percent');
  const [bogoEnabled, setBogoEnabled] = useState(false);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerMatch, setCustomerMatch] = useState(null);
  const [taxRate, setTaxRate] = useState(10);
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [saleSaving, setSaleSaving] = useState(false);
  const saleInProgress = useRef(false);
  const [tender, setTender] = useState('cash');
  const [cashReceived, setCashReceived] = useState('');
  const [receipt, setReceipt] = useState(null);
  const [receiptSearch, setReceiptSearch] = useState('');
  const [returnReceipt, setReturnReceipt] = useState(null);
  const [returnQty, setReturnQty] = useState({});
  const [notice, setNotice] = useState('');
  const [section, setSection] = useState('');
  const [storeMenuOpen, setStoreMenuOpen] = useState(false);
  const [resyncing, setResyncing] = useState(false);

  const refreshRecords = useCallback(async () => {
    const [events, savedSales, savedReturns, savedItems] = await Promise.all([
      db.outbox.toArray(),
      db.sales.orderBy('createdAt').reverse().toArray(),
      db.returns.toArray(),
      db.saleItems.toArray(),
    ]);
    setPending(events.filter((e) => e.status !== 'synced').length);
    setSales(buildReceiptHistory(savedSales, savedReturns, savedItems, activeStoreId));
  }, [activeStoreId]);

  useEffect(() => {
    db.stores.toArray().then((savedStores) => {
      setStores(savedStores.filter((store) => store.active !== false));
    });
  }, []);

  useEffect(() => {
    localStorage.setItem('boutique-active-store-id', activeStoreId);
  }, [activeStoreId]);

  useEffect(() => {
    let current = true;
    const phone = customerPhone.trim().replace(/\s+/g, ' ');
    if (!phone) {
      setCustomerMatch(null);
      return () => {
        current = false;
      };
    }
    db.customers.where('phone').equals(phone).first().then((customer) => {
      if (current) setCustomerMatch(customer || null);
    });
    return () => {
      current = false;
    };
  }, [customerPhone]);

  useEffect(() => {
    const probeAndSync = async () => {
      const available = await checkServerConnection();
      setApiAvailable(available);
      if (available) {
        await syncPending();
        try {
          const response = await fetch(`${API_BASE_URL}/api/stores`, { cache: 'no-store' });
          if (response.ok) {
            const remoteStores = (await response.json()).map((store) => ({
              ...store,
              id: store.code === 'darimac-demo-store' ? 'darimac-demo-store' : store.id,
              active: true,
            }));
            await db.stores.bulkPut(remoteStores);
            setStores(await db.stores.toArray());
          }
        } catch {
          // Continue with the locally cached store list when the API is unavailable.
        }
      }
      await refreshRecords();
    };
    const onlineHandler = () => {
      setOnline(true);
      probeAndSync();
    };
    const offlineHandler = () => setOnline(false);
    window.addEventListener('online', onlineHandler);
    window.addEventListener('offline', offlineHandler);
    refreshRecords();
    probeAndSync();
    const timer = setInterval(probeAndSync, 8000);
    return () => {
      window.removeEventListener('online', onlineHandler);
      window.removeEventListener('offline', offlineHandler);
      clearInterval(timer);
    };
  }, [refreshRecords]);

  useEffect(() => {
    if (location.pathname === '/inventory') setSection('Inventory');
    else if (location.pathname === '/receipts') setSection('Receipts');
    else setSection('');
  }, [location.pathname]);

  const categories = useMemo(
    () => [
      'All items',
      ...new Set(catalog.map((i) => i.product?.category).filter(Boolean)),
    ],
    [catalog],
  );
  const filtered = useMemo(() => {
    return filterCatalog(catalog, category, query);
  }, [catalog, category, query]);
  const requestedPromotionDiscountCents = calculateBogoDiscount(cart, bogoEnabled);
  const manualTotals = calculateTotals(cart, discount, discountKind, taxRate);
  const promotionDiscountCents = Math.min(
    requestedPromotionDiscountCents,
    Math.max(0, manualTotals.subtotal - manualTotals.discountCents),
  );
  const { subtotal, discountCents, taxCents, total } = calculateTotals(
    cart,
    discount,
    discountKind,
    taxRate,
    promotionDiscountCents,
  );
  const insufficientStock = cart.some(
    (line) =>
      (catalog.find((item) => item.id === line.variantId)?.stock ??
        line.stock) < line.quantity,
  );
  const changeCents = Math.max(
    0,
    Math.round((Number(cashReceived) || 0) * 100) - total,
  );
  const returnInputInvalid =
    returnReceipt?.items.some((item) => {
      const quantity = Number(returnQty[item.id] ?? 0);
      const eligible = item.quantity - (returnReceipt.returned[item.id] || 0);
      return !Number.isInteger(quantity) || quantity < 0 || quantity > eligible;
    }) ?? false;
  const hasReturnSelection =
    returnReceipt?.items.some((item) => Number(returnQty[item.id]) > 0) ?? false;

  const addItem = (item) => {
    const found = cart.find((line) => line.variantId === item.id);
    const available = Math.max(0, item.stock || 0);
    if ((found?.quantity || 0) >= available) {
      setNotice(
        available
          ? `Only ${available} of ${item.sku} are available on this terminal.`
          : `${item.sku} is out of stock on this terminal.`,
      );
      return false;
    }
    if (found) {
      setCart((current) =>
        current.map((line) =>
          line.variantId === item.id
            ? { ...line, quantity: line.quantity + 1 }
            : line,
        ),
      );
    } else {
      setCart((current) => [
        ...current,
        {
          variantId: item.id,
          productId: item.productId,
          name: item.product.name,
          sku: item.sku,
          color: item.color,
          size: item.size,
          priceCents: item.priceCents,
          quantity: 1,
          stock: item.stock,
        },
      ]);
    }
    return true;
  };

  const handleBarcode = (event) => {
    if (event.key !== 'Enter') return;
    const found = findScannedVariant(catalog, query);
    if (found) {
      const added = addItem(found);
      setQuery('');
      if (added) setNotice(`${found.product.name} added to cart.`);
    } else if (query.trim()) {
      setNotice(`No exact SKU or barcode match for ${query.trim()}.`);
    }
  };

  const clearCart = () => {
    setCart([]);
    setDiscount('');
    setBogoEnabled(false);
    setCashReceived('');
  };

  const addStore = async () => {
    const name = window.prompt('Enter the new store name');
    if (!name?.trim()) return;
    const locationName = window.prompt('Enter the store location') || '';
    const store = {
      id: makeId(),
      code: makeId().slice(0, 8).toUpperCase(),
      name: name.trim(),
      location: locationName.trim(),
      active: true,
      createdAt: new Date().toISOString(),
    };
    await db.transaction('rw', db.stores, db.outbox, db.syncMeta, async () => {
      await db.stores.add(store);
      await db.outbox.add(await enqueue('STORE_UPSERT', store));
    });
    const nextStores = [...stores, store];
    setStores(nextStores);
    setActiveStoreId(store.id);
    setStoreMenuOpen(false);
    await reloadCatalog();
    await refreshRecords();
    syncPending().then(refreshRecords);
  };

  const removeCartItem = (variantId) => {
    const remaining = cart.filter((item) => item.variantId !== variantId);
    setCart(remaining);
    if (!remaining.length) {
      setDiscount('');
      setBogoEnabled(false);
      setCashReceived('');
    }
  };

  const finishSale = async () => {
    if (!cart.length || saleInProgress.current) return;
    if (
      tender === 'cash' &&
      Math.round((Number(cashReceived) || 0) * 100) < total
    )
      return;
    saleInProgress.current = true;
    setSaleSaving(true);
    let complete;
    let customer;
    let loyaltyPointsEarned = 0;
    try {
      if (customerPhone.trim()) {
        const phone = customerPhone.trim().replace(/\s+/g, ' ');
        customer = await db.customers.where('phone').equals(phone).first();
        if (!customer) {
          if (!customerName.trim()) {
            setNotice('Enter the customer name to add them to loyalty.');
            saleInProgress.current = false;
            setSaleSaving(false);
            return;
          }
          customer = {
            id: makeId(),
            name: customerName.trim(),
            phone,
            points: 0,
            createdAt: new Date().toISOString(),
          };
        }
        loyaltyPointsEarned = Math.floor(total / 100);
      }
      complete = await createLocalSale({
        cart,
        subtotal,
        discountCents,
        taxCents,
        total,
        taxRate,
        tender,
        cashReceived,
        terminalId,
        storeId: activeStoreId,
        storeName: stores.find((store) => store.id === activeStoreId)?.name || 'Boutique Store',
        storeLocation: stores.find((store) => store.id === activeStoreId)?.location || '',
        currency: CURRENCY,
        customer,
        loyaltyPointsEarned,
        promotionDiscountCents,
        promotionName: promotionDiscountCents ? 'Buy 1, get 1 free' : null,
      });
    } catch (error) {
      setNotice(error.message);
      saleInProgress.current = false;
      setSaleSaving(false);
      return;
    }
    setReceipt(complete);
    setCart([]);
    setDiscount('');
    setBogoEnabled(false);
    setCustomerName('');
    setCustomerPhone('');
    setCustomerMatch(null);
    setCashReceived('');
    setPaymentOpen(false);
    saleInProgress.current = false;
    setSaleSaving(false);
    await reloadCatalog();
    await refreshRecords();
    syncPending().then(refreshRecords);
  };

  const openReturn = async (sale) => {
    const items = await db.saleItems.where('saleId').equals(sale.id).toArray();
    const previouslyReturned = await db.returns
      .where('receiptId')
      .equals(sale.receiptId)
      .toArray();
    const returned = previouslyReturned
      .flatMap((r) => r.items || [])
      .reduce(
        (map, item) => ({
          ...map,
          [item.saleItemId]: (map[item.saleItemId] || 0) + item.quantity,
        }),
        {},
      );
    setReturnQty(
      Object.fromEntries(
        items.map((item) => [
          item.id,
          Math.max(0, item.quantity - (returned[item.id] || 0)),
        ]),
      ),
    );
    setReturnReceipt({ ...sale, items, returned });
  };

  const openReceipt = async (sale) => {
    const items = await db.saleItems.where('saleId').equals(sale.id).toArray();
    setReceipt({ ...sale, items });
  };

  const completeReturn = async () => {
    if (!returnReceipt) return;
    const requestedItems = returnReceipt.items
      .filter((item) => Number(returnQty[item.id]) > 0)
      .map((item) => ({
        saleItemId: item.id,
        quantity: Number(returnQty[item.id]),
      }));
    if (!requestedItems.length) return;
    let record;
    try {
      record = await createLocalReturn({
        sale: returnReceipt,
        requestedItems,
        terminalId,
      });
    } catch (error) {
      setNotice(error.message);
      return;
    }
    setReturnReceipt(null);
    await reloadCatalog();
    await refreshRecords();
    syncPending().then(refreshRecords);
    setNotice(`${money(record.amountCents)} refund saved on this device; local stock restored.`);
  };

  const matchingSales = searchReceiptHistory(sales, receiptSearch);

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <Link to="/" className="brand">
          <span className="brand-mark">
            <ShoppingBag size={19} />
          </span>
          <span>
            BOUTIQUE<span className="brand-sub">RETAIL POS</span>
          </span>
        </Link>
        <div className="nav-label">WORKSPACE</div>
        <NavLink
          to="/"
          end
          className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
        >
          <LayoutDashboard size={18} />
          Point of sale
        </NavLink>
        <NavLink
          to="/inventory"
          className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
        >
          <Shirt size={18} />
          Inventory
        </NavLink>
        <NavLink
          to="/receipts"
          className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
        >
          <History size={18} />
          Sales & returns
        </NavLink>
        <div className="sidebar-bottom">
          <button
            type="button"
            className="store-card"
            aria-expanded={storeMenuOpen}
            aria-haspopup="true"
            onClick={() => setStoreMenuOpen((open) => !open)}
          >
            <div className="store-icon">{(stores.find((store) => store.id === activeStoreId)?.name || 'B').slice(0, 1).toUpperCase()}</div>
            <div>
              <strong>{stores.find((store) => store.id === activeStoreId)?.name || 'Boutique Store'}</strong>
              <span>{stores.find((store) => store.id === activeStoreId)?.location || 'Main store'}</span>
            </div>
            <ChevronDown size={15} className={storeMenuOpen ? 'store-chevron open' : 'store-chevron'} />
          </button>
          {storeMenuOpen && (
            <div className="store-menu" role="group" aria-label="Store location">
              {stores.map((store) => (
                <button
                  type="button"
                  className="store-menu-item"
                  key={store.id}
                  aria-current={store.id === activeStoreId ? 'true' : undefined}
                  onClick={async () => {
                    setActiveStoreId(store.id);
                    setStoreMenuOpen(false);
                    setCart([]);
                            setDiscount('');
                            setBogoEnabled(false);
                            setCustomerName('');
                            setCustomerPhone('');
                            setCashReceived('');
                    await reloadCatalog();
                  }}
                >
                  <span>
                    <strong>{store.name}</strong>
                    <small>{store.location || store.code}</small>
                  </span>
                  {store.id === activeStoreId && <Check size={15} aria-label="Current store" />}
                </button>
              ))}
              <button type="button" className="store-menu-add" onClick={addStore}>+ Add store</button>
              <p>Inventory is tracked separately at each store on this device.</p>
            </div>
          )}
          <div className="terminal-caption">
            <span className="green-dot" /> Terminal{' '}
            {terminalId.slice(0, 8).toUpperCase()}
          </div>
        </div>
      </aside>
      <main className="main-area">
        <header className="topbar">
          <div className="breadcrumb">
            <span>Workspace</span>
            <span>/</span>
            <strong>{section || 'Point of sale'}</strong>
          </div>
          <div className="top-actions">
            <div
              className={`sync-badge ${
                online && apiAvailable ? 'online' : 'offline'
              }`}
            >
              {online && apiAvailable ? (
                <Wifi size={15} />
              ) : (
                <WifiOff size={15} />
              )}
              <span>{online && apiAvailable ? 'Online' : 'Offline'}</span>
              <i />
              {pending} pending
            </div>
            <button
              type="button"
              className={`icon-button ${resyncing ? 'syncing' : ''}`}
              title={resyncing ? 'Sync in progress' : 'Retry sync now'}
              aria-label={resyncing ? 'Sync in progress' : 'Retry sync now'}
              disabled={resyncing}
              onClick={async () => {
                setResyncing(true);
                try {
                  await db.outbox.toCollection().modify((event) => {
                    if (event.status !== 'synced') {
                      event.nextAttemptAt = 0;
                      event.status = 'pending';
                    }
                  });
                  const available = await checkServerConnection();
                  setApiAvailable(available);
                  if (!available) {
                    await refreshRecords();
                    setNotice('Cannot sync right now. The POS API is offline; your sales remain saved on this device.');
                    return;
                  }
                  await syncPending();
                  await refreshRecords();
                  const remaining = await db.outbox
                    .filter((event) => event.status !== 'synced')
                    .count();
                  setNotice(
                    remaining === 0
                      ? 'Sync complete. All local sales are up to date.'
                      : `${remaining} item${remaining === 1 ? '' : 's'} still need syncing. Check the backend logs.`,
                  );
                } catch (error) {
                  setNotice(`Sync could not finish: ${error.message}`);
                  await refreshRecords();
                } finally {
                  setResyncing(false);
                }
              }}
            >
              <RefreshCw size={17} />
            </button>
            <div className="signed-in-user" title={`Signed in as ${user.username}`}>
              <div className="avatar">{user.username.slice(0, 1).toUpperCase()}</div>
              <span>{user.username}</span>
            </div>
            <button type="button" className="logout-button" onClick={onLogout} title="Sign out">
              <LogOut size={16} />
              <span>Logout</span>
            </button>
          </div>
        </header>
        <Routes>
          <Route
            path="/"
            element={
              <>
                <div className="page-heading">
                  <div>
                    <div className="eyebrow">STORE OPERATIONS</div>
                    <h1>Point of sale</h1>
                    <p>Quick checkout, even when the internet is away.</p>
                  </div>
                  <div className="today-pill">
                    <Clock3 size={15} />
                    {new Intl.DateTimeFormat('en-US', {
                      weekday: 'short',
                      month: 'short',
                      day: 'numeric',
                    }).format(new Date())}
                  </div>
                </div>
                <div className="pos-layout">
                  <section className="catalog-panel panel">
                    <div className="catalog-top">
                      <div>
                        <h2>
                          Products{' '}
                          <span className="count-pill">{filtered.length}</span>
                        </h2>
                        <p>Scan a barcode or find an item</p>
                      </div>
                      <div className="search-box">
                        <Search size={17} />
                        <input
                          value={query}
                          onChange={(e) => setQuery(e.target.value)}
                          onKeyDown={handleBarcode}
                          placeholder="Search or scan SKU / barcode"
                          autoFocus
                        />
                        <kbd>↵</kbd>
                      </div>
                    </div>
                    <div className="category-row">
                      {categories.map((c) => (
                        <button
                          key={c}
                          onClick={() => setCategory(c)}
                          className={`category-chip ${
                            category === c ? 'selected' : ''
                          }`}
                        >
                          {c}
                        </button>
                      ))}
                    </div>
                    <div className="product-grid">
                      {filtered.map((item) => (
                        <button
                          className="product-card"
                          key={item.id}
                          onClick={() => addItem(item)}
                        >
                          <div
                            className={`product-art art-${item.product?.category?.toLowerCase()}`}
                          >
                            <span>
                              {item.product?.name
                                .split(' ')
                                .map((w) => w[0])
                                .join('')
                                .slice(0, 2)}
                            </span>
                            <div className="art-tag">
                              {item.product?.category}
                            </div>
                            <div className="art-dot" />
                          </div>
                          <div className="product-details">
                            <strong>{item.product?.name}</strong>
                            <span>
                              {item.color} · {item.size}
                            </span>
                            <span className="product-sku">SKU: {item.sku}</span>
                            <div className="product-foot">
                              <b>{money(item.priceCents)}</b>
                              <span
                                className={
                                  item.stock < 3 ? 'stock-low' : 'stock-good'
                                }
                              >
                                {item.stock} in stock
                              </span>
                            </div>
                          </div>
                          <span className="add-product">
                            <Plus size={15} />
                          </span>
                        </button>
                      ))}
                    </div>
                    {filtered.length === 0 && (
                      <div className="empty-state">
                        <Search size={24} />
                        <strong>No matching variants</strong>
                        <span>Try another product name, SKU, or barcode.</span>
                      </div>
                    )}
                  </section>
                  <section className="cart-panel panel">
                    <div className="cart-heading">
                      <div>
                        <div className="cart-title">
                          <h2>Current sale</h2>
                          <span className="count-pill">
                            {cart.reduce((s, i) => s + i.quantity, 0)} items
                          </span>
                        </div>
                        <p>Receipt created after checkout</p>
                      </div>
                      <button
                        className="icon-button small"
                        title="Clear cart"
                        disabled={!cart.length}
                        onClick={clearCart}
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                    {cart.length ? (
                      <div className="cart-lines">
                        {cart.map((line) => (
                          <div className="cart-line" key={line.variantId}>
                            <div className="line-thumb">
                              {line.name.slice(0, 1)}
                            </div>
                            <div className="line-info">
                              <strong>{line.name}</strong>
                              <span>
                                {line.color} / {line.size} · {line.sku}
                              </span>
                              <b>{money(line.priceCents * line.quantity)}</b>
                            </div>
                            <div className="quantity-control">
                              <button
                                onClick={() =>
                                  setCart((c) =>
                                    c.map((i) =>
                                      i.variantId === line.variantId
                                        ? {
                                            ...i,
                                            quantity: Math.max(
                                              1,
                                              i.quantity - 1,
                                            ),
                                          }
                                        : i,
                                    ),
                                  )
                                }
                              >
                                <Minus size={13} />
                              </button>
                              <span>{line.quantity}</span>
                              <button
                                onClick={() =>
                                  setCart((c) =>
                                    c.map((i) =>
                                      i.variantId === line.variantId
                                          ? {
                                              ...i,
                                              quantity: Math.min(
                                                i.quantity + 1,
                                                catalog.find((item) => item.id === i.variantId)?.stock ?? i.stock,
                                              ),
                                            }
                                        : i,
                                    ),
                                  )
                                }
                                  disabled={line.quantity >= (catalog.find((item) => item.id === line.variantId)?.stock ?? line.stock)}
                              >
                                <Plus size={13} />
                              </button>
                            </div>
                            <button
                              className="remove-line"
                              onClick={() => removeCartItem(line.variantId)}
                            >
                              <X size={14} />
                            </button>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="cart-empty">
                        <div className="empty-bag">
                          <ShoppingCart size={23} />
                        </div>
                        <strong>Your cart is ready</strong>
                        <span>Select a product to start this sale.</span>
                        <div className="scan-hint">
                          <Barcode size={15} />
                          Scan any SKU or barcode above
                        </div>
                      </div>
                    )}
                    <div className="totals-area">
                      <div className="checkout-growth-tools">
                        <label className="checkout-promotion-toggle">
                          <input
                            type="checkbox"
                            checked={bogoEnabled}
                            onChange={(event) => setBogoEnabled(event.target.checked)}
                          />
                          <span>
                            <strong>Buy 1, get 1 free</strong>
                            <small>Same variant · {money(promotionDiscountCents)} off</small>
                          </span>
                        </label>
                        <div className="loyalty-customer-fields">
                          <input
                            aria-label="Loyalty customer name"
                            value={customerName}
                            onChange={(event) => setCustomerName(event.target.value)}
                            placeholder="Customer name (optional)"
                          />
                          <input
                            aria-label="Loyalty customer phone"
                            value={customerPhone}
                            onChange={(event) => setCustomerPhone(event.target.value)}
                            placeholder="Phone to earn loyalty points"
                          />
                          {customerPhone.trim() && (
                            <small>
                              {customerMatch
                                ? `${customerMatch.points || 0} point balance · earn ${Math.floor(total / 100)} on this sale`
                                : `Earn 1 point per ${money(100)} spent · saved on this device`}
                            </small>
                          )}
                        </div>
                      </div>
                      <div className="discount-control">
                        <div>
                          <span>Discount</span>
                          <div className="discount-input">
                            <input
                              aria-label="Discount amount"
                              type="number"
                              min="0"
                              max={discountKind === 'percent' ? 100 : undefined}
                              step={discountKind === 'percent' ? 1 : 0.01}
                              value={discount}
                              onChange={(e) => setDiscount(e.target.value)}
                              placeholder="Add discount"
                            />
                            <select
                              aria-label="Discount type"
                              value={discountKind}
                              onChange={(e) => setDiscountKind(e.target.value)}
                            >
                              <option value="percent">%</option>
                              <option value="fixed">{currencySymbol}</option>
                            </select>
                          </div>
                        </div>
                        <div className="tax-control">
                          <span>Tax rate</span>
                          <label>
                            <input
                              type="number"
                              min="0"
                              max="100"
                              value={taxRate}
                              onChange={(e) => setTaxRate(e.target.value)}
                            />
                            %
                          </label>
                        </div>
                      </div>
                      <div className="total-row">
                        <span>Subtotal</span>
                        <b>{money(subtotal)}</b>
                      </div>
                      <div className="total-row">
                        <span>Discount</span>
                        <b className="discount-value">
                          − {money(discountCents)}
                        </b>
                      </div>
                      <div className="total-row">
                        <span>
                          Tax <small>({taxRate || 0}%)</small>
                        </span>
                        <b>{money(taxCents)}</b>
                      </div>
                      <div className="grand-total">
                        <span>Total due</span>
                        <strong>{money(total)}</strong>
                      </div>
                      {insufficientStock && (
                        <div className="stock-warning">
                          Cart quantity exceeds this terminal's available stock.
                        </div>
                      )}
                      <button
                        className="checkout-button"
                        disabled={!cart.length || insufficientStock}
                        onClick={() => setPaymentOpen(true)}
                      >
                        <span>
                          <CircleDollarSign size={17} />
                          Charge customer
                        </span>
                        <b>
                          {money(total)} <span>→</span>
                        </b>
                      </button>
                      <div className="secure-note">
                        <Check size={13} />
                        Sale saves on this device before confirmation
                      </div>
                    </div>
                  </section>
                </div>
              </>
            }
          />
          <Route
            path="/inventory"
            element={<InventoryPage catalog={catalog} reload={reloadCatalog} storeId={activeStoreId} />}
          />
          <Route
            path="/receipts"
            element={
              <ReceiptsPage
                sales={matchingSales}
                search={receiptSearch}
                setSearch={setReceiptSearch}
                onReturn={openReturn}
                onView={openReceipt}
              />
            }
          />
        </Routes>
      </main>
      {notice && (
        <div className="toast-notice">
          <Check size={16} />
          {notice}
          <button onClick={() => setNotice('')}>
            <X size={14} />
          </button>
        </div>
      )}
      {paymentOpen && (
        <div className="modal-backdrop" onClick={() => setPaymentOpen(false)}>
          <div
            className="modal payment-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-heading">
              <div>
                <div className="eyebrow">PAYMENT</div>
                <h2>Complete sale</h2>
              </div>
              <button
                className="icon-button"
                onClick={() => setPaymentOpen(false)}
              >
                <X size={18} />
              </button>
            </div>
            <div className="amount-due">
              <span>Amount due</span>
              <strong>{money(total)}</strong>
            </div>
            <div className="tender-tabs">
              <button
                className={tender === 'cash' ? 'chosen' : ''}
                onClick={() => setTender('cash')}
              >
                <CircleDollarSign size={18} />
                Cash
              </button>
              <button
                className={tender === 'card' ? 'chosen' : ''}
                onClick={() => setTender('card')}
              >
                <CreditCard size={18} />
                Card
              </button>
            </div>
            {tender === 'cash' ? (
              <>
                <label className="field-label">Cash received</label>
                <div className="cash-input">
                    <span>{currencySymbol}</span>
                  <input
                    autoFocus
                    type="number"
                    min="0"
                    step="0.01"
                    value={cashReceived}
                    onChange={(e) => setCashReceived(e.target.value)}
                    placeholder="0.00"
                  />
                  <button
                    onClick={() => setCashReceived((total / 100).toFixed(2))}
                  >
                    Exact
                  </button>
                </div>
                <div className="change-row">
                  <span>Change due</span>
                  <strong>{money(changeCents)}</strong>
                </div>
              </>
            ) : (
              <div className="card-sim-note">
                <CreditCard size={18} />
                <span>
                  Demo card confirmation
                  <br />
                  <small>
                    No payment provider is connected. This records a simulated
                    card tender.
                  </small>
                </span>
              </div>
            )}
            <button
              className="checkout-button modal-charge"
              disabled={
                saleSaving ||
                (tender === 'cash' &&
                  Math.round((Number(cashReceived) || 0) * 100) < total)
              }
              onClick={finishSale}
            >
              <span>
                <Check size={17} />
                {saleSaving
                  ? 'Saving sale...'
                  : tender === 'cash'
                  ? 'Complete cash sale'
                  : 'Confirm simulated card'}
              </span>
              <b>
                {money(total)} <span>→</span>
              </b>
            </button>
          </div>
        </div>
      )}
      {receipt && (
        <div className="modal-backdrop" onClick={() => setReceipt(null)}>
          <div
            className="modal receipt-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-heading no-print">
              <div>
                <div className="eyebrow">SALE COMPLETED</div>
                <h2>Receipt ready</h2>
              </div>
              <button className="icon-button" onClick={() => setReceipt(null)}>
                <X size={18} />
              </button>
            </div>
            <ReceiptView receipt={receipt} />
            <div className="receipt-actions no-print">
              <button
                className="secondary-button"
                onClick={() => window.print()}
              >
                <Printer size={16} />
                Print receipt
              </button>
              <button
                className="primary-button"
                onClick={() => setReceipt(null)}
              >
                New sale <ArrowDownToLine size={16} />
              </button>
            </div>
          </div>
        </div>
      )}
      {returnReceipt && (
        <div className="modal-backdrop" onClick={() => setReturnReceipt(null)}>
          <div
            className="modal return-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-heading">
              <div>
                <div className="eyebrow">
                  RETURN · {returnReceipt.receiptId}
                </div>
                <h2>Refund items</h2>
              </div>
              <button
                className="icon-button"
                onClick={() => setReturnReceipt(null)}
              >
                <X size={18} />
              </button>
            </div>
            <p className="return-help">
              Enter the quantity to return for each item. The refund is recorded
              locally and the stock is restored before sync.
            </p>
            {returnReceipt.items.map((item) => (
              <div className="return-line" key={item.id}>
                <div>
                  <strong>{item.name}</strong>
                  <span>
                    {item.color} / {item.size} ·{' '}
                    {item.quantity - (returnReceipt.returned[item.id] || 0)}{' '}
                    eligible
                  </span>
                </div>
                <input
                  type="number"
                  min="0"
                  step="1"
                  max={item.quantity - (returnReceipt.returned[item.id] || 0)}
                  value={returnQty[item.id] || 0}
                  onChange={(e) =>
                    setReturnQty((q) => ({ ...q, [item.id]: e.target.value }))
                  }
                />
              </div>
            ))}
            <button
              className="primary-button return-confirm"
              onClick={completeReturn}
              disabled={!hasReturnSelection || returnInputInvalid}
            >
              <ArrowLeftRight size={16} />
              Confirm return & refund
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function InventoryPage({ catalog, reload, storeId }) {
  const [term, setTerm] = useState('');
  const [saved, setSaved] = useState(false);
  const [reconciliation, setReconciliation] = useState([]);
  const [physicalCounts, setPhysicalCounts] = useState({});
  const [reconciliationMessage, setReconciliationMessage] = useState('');
  const [modal, setModal] = useState('');
  const [editingId, setEditingId] = useState('');
  const [formError, setFormError] = useState('');
  const [form, setForm] = useState({
    productId: '',
    productName: '',
    category: 'Tops',
    description: '',
    color: '',
    size: '',
    sku: '',
    barcode: '',
    price: '',
    stock: '0',
  });
  const products = Array.from(
    new Map(catalog.map((item) => [item.product?.id, item.product])).values(),
  ).filter(Boolean);
  const refreshReconciliation = useCallback(async () => {
    try {
      const response = await fetch(`${API_BASE_URL}/api/inventory/reconciliation`, {
        cache: 'no-store',
      });
      if (response.ok) {
        const rows = await response.json();
        setReconciliation(Array.isArray(rows) ? rows : []);
      }
    } catch {
      // Keep the inventory page usable offline; reconciliation is server data.
    }
  }, []);
  useEffect(() => {
    refreshReconciliation();
    const timer = setInterval(refreshReconciliation, 10000);
    return () => clearInterval(timer);
  }, [refreshReconciliation]);
  const resolveReconciliation = async (entry) => {
    const rawCount = physicalCounts[entry.id];
    const countedQuantity = Number(rawCount);
    if (rawCount === '' || rawCount === undefined || !Number.isInteger(countedQuantity) || countedQuantity < 0) {
      setReconciliationMessage('Enter a whole number from the verified physical count.');
      return;
    }
    setReconciliationMessage('');
    try {
      const response = await fetch(
        `${API_BASE_URL}/api/inventory/reconciliation/${entry.id}/resolve`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ countedQuantity }),
        },
      );
      if (!response.ok) {
        setReconciliationMessage('Could not reconcile stock. Confirm the backend is running and try again.');
        return;
      }
      setReconciliationMessage(`${entry.sku} reconciled to ${countedQuantity} units.`);
      await refreshReconciliation();
    } catch {
      setReconciliationMessage('Stock could not be reconciled while offline. Try again when connected.');
    }
  };
  const rows = catalog.filter((item) =>
    `${item.product?.name} ${item.sku} ${item.barcode}`
      .toLowerCase()
      .includes(term.toLowerCase()),
  );
  const startProduct = () => {
    setForm({
      productId: '',
      productName: '',
      category: 'Tops',
      description: '',
      color: '',
      size: '',
      sku: '',
      barcode: '',
      price: '',
      stock: '0',
    });
    setEditingId('');
    setFormError('');
    setModal('product');
  };
  const startVariant = (item) => {
    setForm({
      productId: item?.product?.id || products[0]?.id || '',
      productName: item?.product?.name || '',
      category: item?.product?.category || 'Tops',
      description: item?.product?.description || '',
      color: item?.color || '',
      size: item?.size || '',
      sku: item?.sku || '',
      barcode: item?.barcode || '',
      price: item ? (item.priceCents / 100).toFixed(2) : '',
      stock: String(item?.stock ?? 0),
    });
    setEditingId(item?.id || '');
    setFormError('');
    setModal(item ? 'edit' : 'variant');
  };
  const saveCatalogItem = async (event) => {
    event.preventDefault();
    setFormError('');
    const isNewProduct = modal === 'product';
    const isEditing = modal === 'edit';
    const productName = form.productName.trim();
    const category = form.category.trim();
    const color = form.color.trim();
    const size = form.size.trim();
    const sku = form.sku.trim().toUpperCase();
    const barcode = form.barcode.trim();
    const price = Number(form.price);
    const openingStock = Number(form.stock);
    if ((isNewProduct || isEditing) && (!productName || !category)) {
      setFormError('Enter a product name and category.');
      return;
    }
    if (!color || !size || !sku || !barcode) {
      setFormError('Color, size, SKU, and barcode are required.');
      return;
    }
    if (!Number.isFinite(price) || price < 0) {
      setFormError('Enter a valid retail price.');
      return;
    }
    if (!isEditing && (!Number.isInteger(openingStock) || openingStock < 0)) {
      setFormError('Opening stock must be a whole number of zero or more.');
      return;
    }

    const skuMatch = await db.variants.where('sku').equals(sku).first();
    const barcodeMatch = await db.variants.where('barcode').equals(barcode).first();
    if (skuMatch && skuMatch.id !== editingId) {
      setFormError('That SKU is already in use.');
      return;
    }
    if (barcodeMatch && barcodeMatch.id !== editingId) {
      setFormError('That barcode is already in use.');
      return;
    }

    const currentProduct = products.find((item) => item.id === form.productId);
    if (!isNewProduct && !isEditing && !currentProduct) {
      setFormError('Choose a product for this variant.');
      return;
    }
    const product = {
      id: isNewProduct ? makeId() : form.productId,
      name: productName || currentProduct?.name,
      category: category || currentProduct?.category,
      description: form.description.trim() || `${productName || currentProduct?.name} apparel`,
      active: true,
    };
    const variant = {
      id: isEditing ? editingId : makeId(),
      productId: product.id,
      color,
      size,
      sku,
      barcode,
      priceCents: Math.round(price * 100),
      currency: CURRENCY,
      stock: isEditing ? (catalog.find((item) => item.id === editingId)?.stock || 0) : openingStock,
      active: true,
    };
    const created = Date.now();
    try {
      await db.transaction('rw', db.products, db.variants, db.storeStocks, db.movements, db.outbox, db.syncMeta, async () => {
        if (isNewProduct || isEditing) await db.products.put(product);
        if (isEditing) await db.variants.put(variant);
        else await db.variants.add(variant);
        if (isNewProduct || isEditing) {
          await db.outbox.add(
            await enqueue('PRODUCT_UPSERT', product, new Date(created).toISOString()),
          );
        }
        const variantEvent = await enqueue(
          'VARIANT_UPSERT',
          {
            ...variant,
            storeId,
            openingStock: isEditing ? 0 : openingStock,
          },
          new Date(created + 1).toISOString(),
        );
        if (!isEditing && openingStock > 0) {
          await db.movements.add({
            id: makeId(),
            storeId,
            variantId: variant.id,
            type: 'OPENING',
            quantity: openingStock,
            createdAt: variantEvent.createdAt,
            terminalId,
          });
          await db.storeStocks.put({ storeId, variantId: variant.id, quantity: openingStock });
        }
        await db.outbox.add(variantEvent);
      });
      await reload();
      setModal('');
      setSaved(true);
      setTimeout(() => setSaved(false), 2200);
    } catch (error) {
      setFormError(
        error?.name === 'ConstraintError'
          ? 'SKU or barcode already exists. Check both values and try again.'
          : 'Could not save this catalog item. Please try again.',
      );
    }
  };
  const adjust = async (item, value) => {
    const stock = Math.max(0, Number(value) || 0);
    const delta = stock - item.stock;
    if (!delta) return;
    const createdAt = new Date().toISOString();
    await db.transaction(
      'rw',
      db.variants,
      db.storeStocks,
      db.movements,
      db.outbox,
      db.syncMeta,
      async () => {
        await db.storeStocks.put({ storeId, variantId: item.id, quantity: stock });
        if (storeId === 'darimac-demo-store') {
          await db.variants.update(item.id, { stock });
        }
        await db.movements.add({
          id: makeId(),
          storeId,
          variantId: item.id,
          type: 'ADJUSTMENT',
          quantity: delta,
          createdAt,
          terminalId,
        });
        await db.outbox.add(
          await enqueue('ADJUSTMENT', {
            storeId,
            variantId: item.id,
            quantity: delta,
            createdAt,
            terminalId,
          }),
        );
      },
    );
    await reload();
    setSaved(true);
    setTimeout(() => setSaved(false), 1800);
  };
  return (
    <div className="subpage">
      <div className="page-heading">
        <div>
          <div className="eyebrow">STORE OPERATIONS</div>
          <h1>Inventory</h1>
          <p>
            Manage local variant quantities. Updates are logged as stock
            movements.
          </p>
        </div>
        <span className="inventory-count">
          <Shirt size={15} />
          {catalog.length} variants
        </span>
      </div>
      {reconciliation.length > 0 && (
        <section className="panel reconciliation-panel" role="region" aria-label="Stock reconciliation">
          <div className="reconciliation-heading">
            <AlertTriangle size={19} />
            <div>
              <strong>
                {reconciliation.length} stock {reconciliation.length === 1 ? 'exception' : 'exceptions'} need review
              </strong>
              <p>
                Paid offline sales remain recorded. Enter a verified physical count to reconcile cloud stock.
              </p>
            </div>
          </div>
          <div className="reconciliation-list">
            {reconciliation.map((entry) => (
              <div className="reconciliation-row" key={entry.id}>
                <span>
                  <strong>{entry.productName}</strong>
                  <small>{entry.color} · {entry.size} · {entry.sku} · {entry.storeName}</small>
                </span>
                <div className="reconciliation-count">
                  <b>{entry.currentQuantity} in cloud stock</b>
                  <label>
                    <span>Physical count</span>
                    <input
                      type="number"
                      min="0"
                      step="1"
                      value={physicalCounts[entry.id] ?? ''}
                      onChange={(event) =>
                        setPhysicalCounts((counts) => ({
                          ...counts,
                          [entry.id]: event.target.value,
                        }))
                      }
                    />
                  </label>
                  <button
                    className="primary-button inventory-action"
                    onClick={() => resolveReconciliation(entry)}
                    disabled={
                      physicalCounts[entry.id] === undefined ||
                      physicalCounts[entry.id] === '' ||
                      !Number.isInteger(Number(physicalCounts[entry.id])) ||
                      Number(physicalCounts[entry.id]) < 0
                    }
                  >
                    Reconcile
                  </button>
                </div>
              </div>
            ))}
          </div>
          {reconciliationMessage && (
            <p className="reconciliation-message" role="status">
              {reconciliationMessage}
            </p>
          )}
        </section>
      )}
      <section className="panel inventory-panel">
        <div className="table-toolbar">
          <div>
            <h2>Product variants</h2>
            <p>Manage apparel products, variants, prices, and stock.</p>
          </div>
          <div className="inventory-actions">
            <div className="search-box compact">
              <Search size={16} />
              <input
                value={term}
                onChange={(e) => setTerm(e.target.value)}
                placeholder="Search inventory"
              />
            </div>
            <button className="secondary-button inventory-action" onClick={() => startVariant()} disabled={!products.length}>
              Add variant
            </button>
            <button className="primary-button inventory-action" onClick={startProduct}>
              <Plus size={14} /> Add product
            </button>
          </div>
        </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>PRODUCT</th>
                <th>SKU</th>
                <th>COLOR / SIZE</th>
                <th>PRICE</th>
                <th>ON HAND</th>
                <th>STATUS</th>
                <th>ACTION</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((item) => (
                <tr key={item.id}>
                  <td>
                    <div className="table-product">
                      <div className="table-thumb">
                        {item.product?.name.slice(0, 1)}
                      </div>
                      <div>
                        <strong>{item.product?.name}</strong>
                        <span>{item.product?.category}</span>
                      </div>
                    </div>
                  </td>
                  <td className="sku-cell">{item.sku}</td>
                  <td>
                    {item.color} · {item.size}
                  </td>
                  <td>{money(item.priceCents)}</td>
                  <td>
                    <input
                      className="stock-input"
                      aria-label={`Stock for ${item.sku}`}
                      type="number"
                      min="0"
                      defaultValue={item.stock}
                      onBlur={(e) => adjust(item, e.target.value)}
                    />
                  </td>
                  <td>
                    <span
                      className={`status-chip ${
                        item.stock < 3 ? 'warning' : 'good'
                      }`}
                    >
                      {item.stock < 3 ? 'Low stock' : 'In stock'}
                    </span>
                  </td>
                  <td>
                    <button className="text-button" onClick={() => startVariant(item)}>
                      Edit
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {saved && (
          <div className="save-toast">
            <Check size={14} />
            Catalog saved locally and queued to sync
          </div>
        )}
      </section>
      {modal && (
        <div className="modal-backdrop" onClick={() => setModal('')}>
          <form className="modal catalog-modal" onSubmit={saveCatalogItem} onClick={(e) => e.stopPropagation()}>
            <div className="modal-heading">
              <div>
                <div className="eyebrow">APPAREL CATALOG</div>
                <h2>{modal === 'product' ? 'Add product and first variant' : modal === 'edit' ? 'Edit product variant' : 'Add product variant'}</h2>
              </div>
              <button type="button" className="icon-button" aria-label="Close" onClick={() => setModal('')}>
                <X size={16} />
              </button>
            </div>
            {modal === 'variant' ? (
              <label className="catalog-field">
                <span>Product</span>
                <select value={form.productId} onChange={(e) => setForm({ ...form, productId: e.target.value })} required>
                  <option value="">Choose a product</option>
                  {products.map((product) => <option key={product.id} value={product.id}>{product.name}</option>)}
                </select>
              </label>
            ) : (
              <div className="catalog-form-grid">
                <label className="catalog-field catalog-field-wide">
                  <span>Product name</span>
                  <input value={form.productName} onChange={(e) => setForm({ ...form, productName: e.target.value })} maxLength={180} required />
                </label>
                <label className="catalog-field">
                  <span>Category</span>
                  <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
                    {['Tops', 'Dresses', 'Trousers', 'Bottoms', 'Accessories', 'Other'].map((category) => <option key={category}>{category}</option>)}
                  </select>
                </label>
                <label className="catalog-field">
                  <span>Description (optional)</span>
                  <input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
                </label>
              </div>
            )}
            <div className="catalog-section-label">Variant details</div>
            <div className="catalog-form-grid">
              <label className="catalog-field">
                <span>Color</span>
                <input value={form.color} onChange={(e) => setForm({ ...form, color: e.target.value })} maxLength={60} required />
              </label>
              <label className="catalog-field">
                <span>Size</span>
                <input value={form.size} onChange={(e) => setForm({ ...form, size: e.target.value })} maxLength={40} placeholder="e.g. M or One size" required />
              </label>
              <label className="catalog-field">
                <span>SKU</span>
                <input value={form.sku} onChange={(e) => setForm({ ...form, sku: e.target.value })} maxLength={80} required />
              </label>
              <label className="catalog-field">
                <span>Barcode</span>
                <input value={form.barcode} onChange={(e) => setForm({ ...form, barcode: e.target.value })} maxLength={80} required />
              </label>
              <label className="catalog-field">
                <span>Retail price ({CURRENCY})</span>
                <input type="number" min="0" step="0.01" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} required />
              </label>
              {modal !== 'edit' && (
                <label className="catalog-field">
                  <span>Opening stock</span>
                  <input type="number" min="0" step="1" value={form.stock} onChange={(e) => setForm({ ...form, stock: e.target.value })} required />
                </label>
              )}
            </div>
            {formError && <div className="catalog-error" role="alert">{formError}</div>}
            <div className="catalog-actions">
              <button type="button" className="secondary-button inventory-action" onClick={() => setModal('')}>Cancel</button>
              <button type="submit" className="primary-button inventory-action">Save catalog item</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

function ReceiptsPage({ sales, search, setSearch, onReturn, onView }) {
  return (
    <div className="subpage">
      <div className="page-heading">
        <div>
          <div className="eyebrow">STORE OPERATIONS</div>
          <h1>Sales & returns</h1>
          <p>Receipts are saved on this terminal and searchable offline.</p>
        </div>
        <span className="inventory-count">
          <History size={15} />
          {sales.length} receipts
        </span>
      </div>
      <section className="panel inventory-panel">
        <div className="table-toolbar">
          <div>
            <h2>Receipt history</h2>
            <p>Look up a receipt to view it or record a refund.</p>
          </div>
          <div className="search-box compact">
            <Search size={16} />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search receipt ID"
            />
          </div>
        </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>RECEIPT</th>
                <th>DATE / TIME</th>
                <th>PAYMENT</th>
                <th>STATUS</th>
                <th>TOTAL</th>
                <th>ACTION</th>
              </tr>
            </thead>
            <tbody>
              {sales.map((sale) => {
                const hasReturns = sale.returnedQuantity > 0;
                const fullyReturned =
                  sale.soldQuantity > 0 &&
                  sale.returnedQuantity >= sale.soldQuantity;
                const status = fullyReturned
                  ? 'Returned'
                  : hasReturns
                    ? 'Partially returned'
                    : 'Paid';
                return (
                <tr key={sale.id}>
                  <td>
                    <strong className="receipt-id">{sale.receiptId}</strong>
                  </td>
                  <td>{new Date(sale.createdAt).toLocaleString()}</td>
                  <td className="payment-label">
                    {sale.payment?.method === 'cash' ? (
                      <CircleDollarSign size={15} />
                    ) : (
                      <CreditCard size={15} />
                    )}{' '}
                    {sale.payment?.method}
                  </td>
                  <td>
                    <span className={`status-chip ${hasReturns ? 'warning' : 'good'}`}>
                      {status}
                    </span>
                    {hasReturns && (
                      <small className="return-summary">
                        {sale.returnCount} refund{sale.returnCount === 1 ? '' : 's'} · {money(sale.returnedAmountCents)}
                      </small>
                    )}
                  </td>
                  <td>
                    <strong>{money(sale.totalCents)}</strong>
                  </td>
                  <td className="receipt-actions-cell">
                    <div className="receipt-row-actions">
                      <button
                        type="button"
                        className="secondary-button receipt-row-action"
                        onClick={() => onView(sale)}
                      >
                        <Printer size={13} />
                        View / print
                      </button>
                      <button
                        type="button"
                        className="secondary-button receipt-row-action return-row-action"
                        onClick={() => onReturn(sale)}
                        disabled={fullyReturned}
                      >
                        {fullyReturned ? 'Fully returned' : 'Return'}
                        {!fullyReturned && <ArrowLeftRight size={13} />}
                      </button>
                    </div>
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
          {!sales.length && (
            <div className="empty-state history-empty">
              <History size={24} />
              <strong>No receipts found</strong>
              <span>Completed sales will appear here for offline lookup.</span>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

function ReceiptView({ receipt }) {
  const items = receipt.items || [];
  return (
    <div className="receipt-paper">
      <div className="receipt-brand">
        <div className="receipt-logo">B</div>
        <strong>{receipt.storeName || 'BOUTIQUE STORE'}</strong>
        <span>{receipt.storeLocation || 'Main store'}</span>
      </div>
      <div className="receipt-rule" />
      <div className="receipt-meta">
        <span>RECEIPT</span>
        <strong>{receipt.receiptId}</strong>
        <span>{new Date(receipt.createdAt).toLocaleString()}</span>
        <span>Terminal {receipt.terminalId}</span>
        {receipt.customerName && <span>Customer: {receipt.customerName}</span>}
        {receipt.promotionName && <span>Offer: {receipt.promotionName}</span>}
      </div>
      <div className="receipt-rule" />
      <div className="receipt-items">
        {items.map((item) => (
          <div className="receipt-item" key={item.id}>
            <span>
              {item.quantity} × {item.name}
              <small>
                {item.color} / {item.size}
              </small>
            </span>
            <b>{money(item.unitPriceCents * item.quantity)}</b>
          </div>
        ))}
      </div>
      <div className="receipt-rule" />
      <div className="receipt-totals">
        <span>
          Subtotal <b>{money(receipt.subtotalCents)}</b>
        </span>
        <span>
          Discount <b>− {money(receipt.discountCents)}</b>
        </span>
        <span>
          Tax <b>{money(receipt.taxCents)}</b>
        </span>
        <strong>
          Total <b>{money(receipt.totalCents)}</b>
        </strong>
        <span>
          Paid by {receipt.payment?.method}{' '}
          <b>{money(receipt.payment?.receivedCents)}</b>
        </span>
        {receipt.payment?.method === 'cash' && (
          <span>
            Change <b>{money(receipt.payment?.changeCents)}</b>
          </span>
        )}
        {receipt.loyaltyPointsEarned > 0 && (
          <span>Loyalty points earned <b>{receipt.loyaltyPointsEarned}</b></span>
        )}
      </div>
      <div className="receipt-rule" />
      <div className="receipt-thanks">
        Thank you for shopping with us.
        <br />
        We hope to see you again!
      </div>
    </div>
  );
}

export default App;
