// QureLab: standard Shopify events and two button clicks of the Shopify / MiFunnel split test.
// Contract: shopify-stats, docs/split/API-events.md. Five fields make the event, the rest is optional
// context. Only the fields of the contract are ever sent, and only values of the form it allows.
//
// Installed by hand: Shopify admin, Settings, Customer events, "QureLab AB Analytics", permission "Analytics".
// This file is its source and is not a part of the theme.
const ENDPOINT = 'https://qurelab.qureskincare.dev/api/collect/shopify-events';
const PIXEL_VERSION = '3.0';
const EVENTS = [
  'page_viewed',
  'product_viewed',
  'product_added_to_cart',
  'checkout_started',
  'checkout_contact_info_submitted',
  'checkout_shipping_info_submitted',
  'payment_info_submitted',
  'checkout_completed',
  // Published by the theme: snippets/n-button-click-events.liquid.
  'buy_click',
  'checkout_click',
];
// Shipping Insurance: the cart drawer adds it by itself, all its price tiers are variants of this product.
const INSURANCE_PRODUCT_ID = '7813366743279';
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
// The theme writes the cookie a moment after the first page_viewed.
const WAIT_UNTIL = Date.now() + 3000;
const NO_CONSENT = {};

// ---------- Consent and the QureLab id ----------

// The pixel needs the permission "Analytics" in its settings: without it Shopify does not run it.
// This follows a change on the open page.
let allowed = true;
// The theme deletes the cookie when consent is withdrawn, also from another tab.
let cookieSeen = false;

api.customerPrivacy.subscribe('visitorConsentCollected', (event) => {
  allowed = event.customerPrivacy.analyticsProcessingAllowed === true;
});

// The cart writes the same id as _ql_split. Used only in checkout, where the cookie may be out of reach.
function checkoutId(event) {
  const checkout = event.data?.checkout;
  const path = event.context?.document?.location?.pathname || '';
  const attributes = checkout ? checkout.attributes : /^\/checkouts?\//.test(path) && init.data?.cart?.attributes;
  return (attributes || []).find(({ key }) => key === '_ql_split')?.value || null;
}

async function savedId(event) {
  const cookie = await browser.cookie.get('ql_split_vid');
  if (!cookie) return cookieSeen ? NO_CONSENT : checkoutId(event);
  cookieSeen = true;
  try {
    return JSON.parse(decodeURIComponent(cookie)).order || checkoutId(event);
  } catch (e) {
    return 'invalid';
  }
}

async function qurelabId(event) {
  for (;;) {
    const id = await savedId(event);
    if (id === NO_CONSENT) return id;
    if (id) return UUID.test(id) ? id : 'invalid';
    if (Date.now() >= WAIT_UNTIL) return null;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

// "7813366743279" or "gid://shopify/Product/7813366743279"
const idOf = (id) => String(id ?? '').split('/').pop();

const isInsuranceProduct = (variant) => idOf(variant?.product?.id) === INSURANCE_PRODUCT_ID;

function isInsurance(event) {
  return event.name === 'product_added_to_cart' && isInsuranceProduct(event.data?.cartLine?.merchandise);
}

// ---------- Optional context ----------

const oneOf = (...values) => (value) => values.includes(value);
const like = (pattern) => (value) => typeof value === 'string' && pattern.test(value);

// The rules of the contract. A value that does not fit stays in the browser: an address can hold
// a token, and anyone on the page can publish buy_click with any data.
const FIELDS = {
  pixel_version: like(/^\d{1,2}(?:\.\d{1,2}){0,2}$/),
  page_path: (value) => value.length <= 255 && like(/^(?!.*[a-z0-9]{24})(?!.*\d{9})(?!.*[0-9a-f]{8}-[0-9a-f]{4}-)(?:\/|\/[a-z]{2}(?:-[a-z]{2,4})?|(?:\/[a-z]{2}(?:-[a-z]{2,4})?)?(?:\/cart|\/search|\/collections|\/(?:products|collections|pages|blogs|policies)\/[a-z0-9_-]+|\/collections\/[a-z0-9_-]+\/products\/[a-z0-9_-]+|\/blogs\/[a-z0-9_-]+\/[a-z0-9_-]+))$/)(value),
  page_type: oneOf('home', 'product', 'collection', 'page', 'cart', 'search', 'blog', 'policy', 'account', 'checkout', 'thank_you', 'other'),
  product_id: like(/^[1-9]\d{0,13}$/),
  variant_id: like(/^[1-9]\d{0,13}$/),
  button_type: oneOf('product_form', 'sticky_bar', 'landing_block', 'bundle', 'cart_drawer', 'cart_page', 'express_checkout', 'other'),
  purchase_type: oneOf('one_time', 'subscription', 'mixed'),
  quantity: (value) => Number.isInteger(value) && value >= 1 && value <= 1000,
  cart_value: (value) => typeof value === 'number' && value >= 0 && value <= 100000000,
  currency: like(/^[A-Z]{3}$/),
  session_id: like(/^s_[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/),
  checkout_id: like(/^c_[0-9a-f]{32}$/),
  device_type: oneOf('desktop', 'mobile', 'tablet'),
  browser: oneOf('chrome', 'safari', 'firefox', 'edge', 'opera', 'samsung_internet', 'facebook', 'instagram', 'tiktok', 'other'),
  market: like(/^[A-Z]{2}$/),
};

// These two are asked for once, when the pixel starts, and used as soon as they are known.
let sessionId;
let country;

// A random id of the browser tab, not event.clientId.
(async () => {
  const saved = await browser.sessionStorage.getItem('ql_px_session');
  sessionId = saved || `s_${crypto.randomUUID()}`;
  if (!saved) await browser.sessionStorage.setItem('ql_px_session', sessionId);
})().catch(() => {});

(async () => {
  country = await browser.cookie.get('localization');
})().catch(() => {});

// The token opens the checkout, so only a part of its hash leaves the browser.
async function hashOf(token) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`ql_checkout:${token}`));
  const hex = [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return `c_${hex.slice(0, 32)}`;
}

const PAGE_TYPES = {
  products: 'product', collections: 'collection', pages: 'page', blogs: 'blog', policies: 'policy',
  cart: 'cart', search: 'search', account: 'account', checkout: 'checkout', checkouts: 'checkout',
};

// Checkout, order and account addresses hold tokens: those pages get a type only.
function pageOf(event) {
  const parts = event.context.document.location.pathname.toLowerCase().split('/').filter(Boolean);
  const locale = /^[a-z]{2}(-[a-z]{2,4})?$/.test(parts[0]) ? `/${parts.shift()}` : '';
  const [root] = parts;
  if (!root) return { page_type: 'home', page_path: locale || '/' };

  const inCollection = root === 'collections' && parts[2] === 'products';
  const type = inCollection ? 'product' : PAGE_TYPES[root] || 'other';
  if (type === 'checkout') return { page_type: /^thank[-_]you$/.test(parts[parts.length - 1]) ? 'thank_you' : type };
  if (type === 'account' || type === 'other') return { page_type: type };

  // /pages/creator/<name> becomes /pages/creator, /cart/<link> becomes /cart.
  const keep = inCollection ? 4 : { blogs: 3, cart: 1, search: 1 }[root] || 2;
  return { page_type: type, page_path: `${locale}/${parts.slice(0, keep).join('/')}` };
}

const BROWSERS = [
  ['instagram', /Instagram/],
  ['facebook', /FBAN|FBAV|FB_IAB/],
  ['tiktok', /TikTok|musical_ly|BytedanceWebview/],
  ['samsung_internet', /SamsungBrowser/],
  ['edge', /Edg(e|A|iOS)?\//],
  ['opera', /OPR\/|OPT\/|OPiOS/],
  ['firefox', /Firefox|FxiOS/],
  ['chrome', /Chrome|CriOS/],
  ['safari', /Safari/],
];

function deviceOf(event) {
  const ua = event.context.navigator.userAgent;
  if (!ua) return {};
  // Safari on an iPad calls itself a Mac.
  const ipad = /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const tablet = ipad || /Tablet/.test(ua) || (/Android/.test(ua) && !/Mobile/.test(ua));
  const mobile = /Mobi|iPhone|iPod|Android/.test(ua);
  return {
    device_type: tablet ? 'tablet' : mobile ? 'mobile' : 'desktop',
    browser: (BROWSERS.find(([, pattern]) => pattern.test(ua)) || ['other'])[0],
  };
}

// The one value all of them have, or nothing.
const only = (values) => (new Set(values).size === 1 ? values[0] : undefined);
const sum = (values) => values.reduce((total, value) => total + value, 0);

// Shipping Insurance is not what the visitor came to buy: without this every cart with it
// would have two products and every subscription would be "mixed".
function checkoutGoods(checkout) {
  const all = checkout.lineItems || [];
  const lines = all.filter(({ variant }) => !isInsuranceProduct(variant));
  const insurance = all.filter(({ variant }) => isInsuranceProduct(variant));
  const value = checkout.subtotalPrice?.amount - sum(insurance.map((line) => line.finalLinePrice?.amount));
  return {
    product_id: idOf(only(lines.map(({ variant }) => variant?.product?.id))),
    variant_id: idOf(only(lines.map(({ variant }) => variant?.id))),
    purchase_type: lines.length
      ? only(lines.map((line) => (line.sellingPlanAllocation ? 'subscription' : 'one_time'))) || 'mixed'
      : undefined,
    quantity: sum(lines.map((line) => line.quantity)),
    cart_value: Math.round(value * 100) / 100,
    currency: checkout.subtotalPrice?.currencyCode,
  };
}

function goodsOf(event) {
  const { productVariant, cartLine, checkout } = event.data || {};
  if (checkout) return checkoutGoods(checkout);
  const variant = cartLine?.merchandise || productVariant;
  if (variant) return { product_id: idOf(variant.product?.id), variant_id: idOf(variant.id), quantity: cartLine?.quantity };
  // buy_click and checkout_click: what the theme said, and nothing else of it.
  const { button_type, product_id, variant_id, purchase_type, quantity, cart_value, currency } = event.customData || {};
  return { button_type, product_id: idOf(product_id), variant_id: idOf(variant_id), purchase_type, quantity, cart_value, currency };
}

// Starts reading the context and returns a function that gives what is known by the moment of the call.
// Nobody waits for the rest, and a part that fails leaves the others alone.
function contextOf(event) {
  const found = { pixel_version: PIXEL_VERSION };
  for (const read of [pageOf, goodsOf, deviceOf]) {
    try {
      Object.assign(found, read(event));
    } catch (e) {
      // The event goes without these fields.
    }
  }
  const checkout = event.data?.checkout;
  if (checkout?.token) hashOf(checkout.token).then((id) => { found.checkout_id = id; }).catch(() => {});

  return () => {
    const all = { ...found, session_id: sessionId, market: checkout?.localization?.country?.isoCode || country };
    const known = Object.entries(all).filter(([name, value]) => value != null && FIELDS[name]?.(value));
    const context = Object.fromEntries(known);
    // A sum without its currency says nothing.
    if (!context.currency || context.cart_value === undefined) {
      delete context.currency;
      delete context.cart_value;
    }
    return context;
  };
}

// ---------- Sending ----------

async function send(event) {
  if (isInsurance(event)) return;
  try {
    const context = contextOf(event);
    const id = await qurelabId(event);
    if (!allowed || id === NO_CONSENT) return;
    await fetch(ENDPOINT, {
      method: 'POST',
      keepalive: true,
      credentials: 'omit',
      body: JSON.stringify({
        ...context(),
        qurelab_id: id,
        event_id: event.id,
        event_name: event.name,
        event_timestamp: event.timestamp,
        platform: 'shopify',
      }),
    });
  } catch (e) {
    // Analytics never gets in the way of the store.
  }
}

EVENTS.forEach((name) => analytics.subscribe(name, send));
