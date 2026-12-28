/* events */

document.addEventListener('DOMContentLoaded', () => {
    bindForms();
    qlSyncArm().then(ensureInsurance).then(qlStampSplit);
});

// The answer about consent came or changed after the drawer was ready.
document.addEventListener('ql.split', () => qlStampSplit());

document.addEventListener('cart.requestComplete', (event) => {
    scheduleReload(event.detail || {});
});



/*  render  */

// Section Rendering API ids: theme section filenames (verified to resolve
// both in GET /?sections= and in bundled Cart API responses).
const SECTION_ID = 'n-footer-cart-drawer';
const CART_SECTION_ID = 'cart';

const sectionsList = () => {
    return footer_cart_drawer_template == 'cart'
        ? SECTION_ID + ',' + CART_SECTION_ID
        : SECTION_ID;
};

// Coalesce overlapping cart.requestComplete events into a single reload at a
// time; the freshest detail wins, so concurrent morphs never interleave.
let pendingReloadDetail = null;
let reloadRunning = false;

const scheduleReload = (detail) => {
    pendingReloadDetail = detail;
    if (reloadRunning) return;
    reloadRunning = true;

    (async () => {
        while (pendingReloadDetail) {
            const current = pendingReloadDetail;
            pendingReloadDetail = null;
            try {
                await reloadDrawer(current);
            } catch (error) {
                console.error(error);
            }
        }
        reloadRunning = false;
    })();
};

const reloadDrawer = async (detail) => {
    const source = detail.source;

    if (detail.sections && detail.sections[SECTION_ID]) {
        await applySections(detail.sections);
    }
    else {
        if (detail.sections) warnSectionsFallback();
        await fetchSectionsGET();
    }

    if (source === 'addToCart' || source === 'addToCartJson') {
        showCart();
    }

    if (detail.cart && typeof detail.cart.item_count === 'number') {
        setCartCount(detail.cart.item_count);
    }
    else {
        getCartState().then(cart => {
            if (cart) setCartCount(cart.item_count);
        });
    }

    bindForms();

    loadScriptOnce('footer-cart-drawer-swiper', 'https://qureskincaredns-stable.com/assets/js/swiper.js');

    // Carts filled by other scripts (bundles, native form posts) never went
    // through qlEnsureArm.
    await qlSyncArm();

    // Skipped after its own request, so a rejected insurance update can't loop.
    if (source !== 'insurance') {
        await ensureInsurance();
    }

    await qlStampSplit();
};

const refreshDrawer = () => {
    return fetchSectionsGET().then(() => {
        bindForms();
        loadScriptOnce('footer-cart-drawer-swiper', 'https://qureskincaredns-stable.com/assets/js/swiper.js');
    });
};

const setCartCount = (count) => {
    const counter = document.querySelector('.cart-count');
    if (counter) counter.textContent = count;
};

let sectionsFallbackWarned = false;
const warnSectionsFallback = () => {
    if (sectionsFallbackWarned) return;
    sectionsFallbackWarned = true;
    console.warn('Cart drawer: bundled sections missing in response, falling back to section fetch');
};

const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));

const morphSectionHtml = (html, targetId) => {
    const current = document.getElementById(targetId);
    if (!current) return;

    const temp = document.createElement('div');
    temp.innerHTML = html;

    const next = temp.querySelector('#' + targetId);
    if (!next) return;

    // Keyboard users must not lose their place when the re-render removes the
    // focused control (or lands while the drawer has just opened).
    const drawer = current.closest('dialog');
    const focused = drawer && drawer.contains(document.activeElement) ? document.activeElement : null;
    const focusedFormId = focused ? focused.closest('form[id]')?.id : null;

    morphdom(current, next, {
        getNodeKey(node) {
            return node.nodeType === Node.ELEMENT_NODE ? node.getAttribute('id') : undefined;
        }
    });

    if (!drawer || !drawer.open || drawer.contains(document.activeElement)) return;
    const sameControl = focusedFormId ? document.getElementById(focusedFormId)?.querySelector('button') : null;
    (sameControl || drawer.querySelector('.flyout-cart__close'))?.focus();
};

const applySections = async (sectionsObj, { allowGetFallback = true } = {}) => {
    const drawerHtml = sectionsObj ? sectionsObj[SECTION_ID] : null;

    if (drawerHtml == null) {
        warnSectionsFallback();
        if (allowGetFallback) {
            await fetchSectionsGET();
        }
        else {
            await legacyReload();
        }
        return;
    }

    morphSectionHtml(drawerHtml, 'cart-dynamic-content');

    if (footer_cart_drawer_template == 'cart') {
        const cartHtml = sectionsObj[CART_SECTION_ID];
        if (cartHtml == null) {
            await updateSection(CART_SECTION_ID, 'main-cart-dynamic-content');
        }
        else {
            morphSectionHtml(cartHtml, 'main-cart-dynamic-content');
        }
    }

    await nextFrame();
};

const fetchSectionsGET = () => {
    return fetch(location.pathname + '/?sections=' + sectionsList(), { priority: 'high' })
        .then(res => res.json())
        .then(sections => applySections(sections, { allowGetFallback: false }))
        .catch(async (error) => {
            console.error('Error fetching cart sections:', error);
            await legacyReload();
        });
};

const legacyReload = async () => {
    if (footer_cart_drawer_template == 'cart') {
        await updateSection(CART_SECTION_ID, 'main-cart-dynamic-content');
    }
    await updateSection(SECTION_ID, 'cart-dynamic-content');
};

const updateSection = (section_id, targetElement) => {
    const currentDrawer = document.getElementById(targetElement);
    if (!currentDrawer) return;

    return fetch(location.pathname + '/?section_id=' + section_id, { priority: 'high' })
            .then(res => res.text())
            .then(html => {
                morphSectionHtml(html, targetElement);
                return nextFrame();
            });
};

const bindForms = () => {
    //clear all binds before if they are exist
    document.querySelectorAll('form[action$="/cart/add"]').forEach((form) => {
        if (form.getAttribute('data-static') === 'true') {
            return;
        }
        form.replaceWith(form.cloneNode(true));
    });

    toogleInsurance();

    document.querySelectorAll('form[action$="/cart/add"]').forEach((form) => {
        if (form.getAttribute('data-static') === 'true') {
            return;
        }
        form.addEventListener('submit', (e) => {
            e.preventDefault();
            const formData = new FormData(form);
            addToCart(formData);
        });
        // The purchase-form scripts bind the same addToCart handler unless this flag is set;
        // without it a form bound here first got a second listener and added every item twice.
        form.dataset.bound = '1';
    });

    //clear all binds before if they are exist
    document.querySelectorAll('form[action$="/cart/change"]').forEach((form) => {
        form.replaceWith(form.cloneNode(true));
    });

    document.querySelectorAll('form[action$="/cart/change"]').forEach((form) => {
        form.addEventListener('submit', (e) => {
            e.preventDefault();
            const formData = new FormData(form);
            changeCart(formData);
        });
    });
}

// Opens the drawer dialog the way the header's cart icon does (header.js), but
// directly: a synthetic click on #cartCanvasBtn re-ran every third-party click
// listener inside the add-to-cart tap and cost ~150 ms of INP on mid-range
// phones. Listeners can cancel `cart.beforeOpen` to keep the drawer closed.
const showCart = () => {
    if (footer_cart_drawer_template == 'cart') return;

    const cartDrawer = document.getElementById('cartCanvas');
    if (!cartDrawer || cartDrawer.open) return;
    if (!document.dispatchEvent(new CustomEvent('cart.beforeOpen', { cancelable: true }))) return;

    document.body.style.top = `-${window.scrollY}px`;
    cartDrawer.showModal();
    if (!cartDrawer.contains(document.activeElement)) cartDrawer.querySelector('.flyout-cart__close')?.focus();
};

// `adding` shows the skeleton row for an incoming item (add flows only);
// plain loading just dims the current content (change/clear flows).
const setLoading = (state, adding = false) => {
    const content = document.getElementById('cart-dynamic-content');
    if (!content) return;
    content.classList.toggle('is-loading', state);
    content.classList.toggle('is-adding', state && adding);
};



/*  dynamic upsells A/B arm  */

// The <head> script puts every visitor in the test in an arm (window.QL.arm);
// visitors outside it (another country when the test is USA-only) get none. The arm has to sit on the cart as the `_ql_arm` attribute:
// Liquid reads it to choose the upsell list, and Shopify copies it onto the
// order for QureLab. A cart whose arm the visitor no longer has (another
// country, test switched off) is cleared, so its order stays outside the test.
const qlArm = () => (window.QL && window.QL.arm) || '';

const qlNeedsArm = () => {
    const content = document.getElementById('cart-dynamic-content');
    return Boolean(content && (content.dataset.qlArm || '') !== qlArm());
};

// Before an add: stamp the cart first, so the drawer rendered by the add
// already shows the right list. Fails open — an unstamped cart shows the
// regular upsells and its order stays outside the test.
const qlEnsureArm = async () => {
    if (!qlNeedsArm()) return;
    try {
        await cartPost('cart/update.js', { attributes: { _ql_arm: qlArm(), _ql_split: qlSplitId() } });
        document.getElementById('cart-dynamic-content').dataset.qlArm = qlArm();
    } catch (error) {
        console.error(error);
    }
};

// For a cart that already has items but no, an outdated or a stray arm: stamp
// or clear it and re-render the drawer.
const qlSyncArm = async () => {
    if (!qlNeedsArm() || !document.querySelector('#cart-dynamic-content .flyout-cart__list')) return;
    try {
        const res = await cartPost('cart/update.js', withSections({ attributes: { _ql_arm: qlArm() } }));
        if (res.sections && res.sections[SECTION_ID]) {
            await applySections(res.sections);
            bindForms();
        }
    } catch (error) {
        console.error(error);
    }
};

/*  Shopify / MiFunnel split  */

// The visitor's id for orders goes on the cart as `_ql_split` (see
// n-mi-redirect.liquid). window.qlSplit() gives it with the consent as it is
// now. Not allowed, or no split on this page: the cart gets no id. Not known:
// nothing new is written, and an id already on the cart stays only if it is
// this visitor's own. Never throws. (Not named qlSplit: a clash with the
// global of that name could stop this whole file.)
const qlSplitId = () => {
    try {
        const split = window.qlSplit ? window.qlSplit() : null;
        if (!split || split.allowed === false) return '';
        if (split.allowed) return split.id;
        const stamped = document.getElementById('cart-dynamic-content').dataset.qlSplit || '';
        return stamped === split.id ? stamped : '';
    } catch (error) {
        return '';
    }
};

// Analytics only, so it stands apart from the cart: it runs after the cart's own
// requests, renders nothing, gives up after 2 seconds and never throws. The
// first add carries the id along with the arm, without a request of its own.
//
// data-ql-split is what the cart really holds: Liquid renders it, and here it
// changes only when the answer is a success and shows the id written. Anything
// else leaves it as it was, so the next cart change or page tries again.
// (cartPost does not look at the HTTP status, hence a fetch of its own.)
const qlWriteSplit = async () => {
    const limit = new AbortController();
    const timer = setTimeout(() => limit.abort(), 2000);
    try {
        const content = document.getElementById('cart-dynamic-content');
        const stamped = content.dataset.qlSplit || '';
        const split = qlSplitId();
        if (stamped === split || !(stamped || content.querySelector('.flyout-cart__list'))) return;
        const response = await fetch((window.Shopify?.routes?.root || '/') + 'cart/update.js', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ attributes: { _ql_split: split } }),
            signal: limit.signal
        });
        if (!response.ok) return;
        const { attributes } = await response.json();
        if (attributes && (attributes._ql_split || '') === split) content.dataset.qlSplit = split;
    } catch (error) {
        // Not saved: see above.
    } finally {
        clearTimeout(timer);
    }
};

// One request at a time: clearing a stray id and writing the visitor's own can
// follow each other closely, and the later one has to win.
let splitWriting = false;
let splitAgain = false;

const qlStampSplit = async () => {
    splitAgain = true;
    if (splitWriting) return;
    splitWriting = true;
    while (splitAgain) {
        splitAgain = false;
        await qlWriteSplit();
    }
    splitWriting = false;
};



/*  request helpers  */

const cartPost = (path, body) => {
    const isFormData = body instanceof FormData;

    return fetch((window.Shopify?.routes?.root || '/') + path, {
        method: 'POST',
        priority: 'high',
        headers: isFormData ? undefined : { 'Content-Type': 'application/json' },
        body: isFormData ? body : JSON.stringify(body)
    })
    .then(response => response.json());
};

// Ask the Cart API to render the drawer (and cart page) sections in the same
// response as the mutation, so no follow-up render request is needed.
const withSections = (body) => {
    if (body instanceof FormData) {
        body.set('sections', sectionsList());
        body.set('sections_url', window.location.pathname);
        return body;
    }
    return Object.assign({}, body, {
        sections: sectionsList(),
        sections_url: window.location.pathname
    });
};

const parseDiscountCodes = (value) => {
    return String(value || '')
        .split(',')
        .map(code => code.trim())
        .filter(Boolean);
};

const siteDiscount = () => {
    return typeof footer_cart_drawer_discount !== 'undefined' ? footer_cart_drawer_discount : null;
};

// cart/update.js { discount } replaces the cart's whole code set, so codes the
// cart already honours (e.g. an offer code from an earlier add) are re-sent.
const withAppliedCodes = (cart, codes) => {
    const applied = ((cart && cart.discount_codes) || [])
        .filter(entry => entry.applicable)
        .map(entry => entry.code);

    return [...new Set([...applied, ...codes])];
};

// Threshold-gift decisions extracted from toogleGift: which gifts must be
// added or removed given the current cart totals and the gift forms on page.
const computeGiftOps = (cart) => {
    const gifts_adding = [];
    const gift_updating = {};

    document.querySelectorAll('form.footer-cart-drawer-gift[action$="/cart/add"]').forEach((form) => {
        const formData = new FormData(form);
        const price_limit = formData.get('properties[_price_limit]');

        const giftItem = cart.items.find(item =>
            item.id === +(formData.get('id')) &&
            item.properties &&
            item.properties['_required_validation']
        );

        if (!giftItem) {
            if (cart.total_price >= price_limit) {
                gifts_adding.push({
                    id: +(formData.get('id')),
                    properties: {
                        _required_validation: formData.get('properties[_required_validation]')
                    },
                    quantity: 1
                });
            }
        }
        else if (cart.total_price < price_limit) {
            gift_updating[formData.get('id')] = 0;
        }
    });

    return { gifts_adding, gift_updating };
};

// A product gift may stay in the cart only while its parent line (the one
// whose properties[_gift] points at it) is present. When the parent is
// removed, its conditional discount no longer applies and the "gift" would
// linger as a paid line - so orphaned gifts are removed by line key.
//
// The same applies to the optional-subscription add-on (see
// n-product-optional-subscription.js): its line carries
// properties[_optional_subscription_parent] = parent variant id, and it is
// removed once no line with that variant id remains in the cart.
const computeOrphanGiftOps = (cart) => {
    const updates = {};

    cart.items.forEach(item => {
        if (!item.properties) return;

        const giftRef = item.properties['_product_gift'];
        if (giftRef) {
            const parentExists = cart.items.some(parent =>
                parent.properties && parent.properties['_gift'] == giftRef
            );

            if (!parentExists) {
                updates[item.key] = 0;
            }
            return;
        }

        const parentRef = item.properties['_optional_subscription_parent'];
        if (parentRef) {
            const parentExists = cart.items.some(parent =>
                parent.key !== item.key && String(parent.id) === String(parentRef)
            );

            if (!parentExists) {
                updates[item.key] = 0;
            }
        }
    });

    return updates;
};

// Apply pending gift mutations with the minimum number of requests; the last
// mutating request carries the sections payload. Does not dispatch
// intermediate events - the caller dispatches a single terminal event.
const finishMutations = async (cart, giftOps, sectionsAlready) => {
    const { gifts_adding, gift_updating } = giftOps;
    const hasAdditions = gifts_adding.length > 0;
    const hasRemovals = Object.keys(gift_updating).length > 0;

    let sections = sectionsAlready || null;

    if (hasAdditions && hasRemovals) {
        await cartPost('cart/add.js', { items: gifts_adding });
        const res = await cartPost('cart/update.js', withSections({ updates: gift_updating }));
        cart = res;
        sections = res.sections || sections;
    }
    else if (hasAdditions) {
        const res = await cartPost('cart/add.js', withSections({ items: gifts_adding }));
        sections = res.sections || sections;
        // add.js returns only the added lines, so patch the count locally
        cart = Object.assign({}, cart, {
            item_count: cart.item_count + gifts_adding.reduce((total, item) => total + item.quantity, 0)
        });
    }
    else if (hasRemovals) {
        const res = await cartPost('cart/update.js', withSections({ updates: gift_updating }));
        cart = res;
        sections = res.sections || sections;
    }

    return { cart, sections };
};

const dispatchComplete = (source, extra) => {
    const detail = Object.assign({ source }, extra || {});
    const event = new CustomEvent('cart.requestComplete', { detail });
    document.dispatchEvent(event);
};

// Paint the drawer as soon as a mutating response arrives, before the
// gift/discount follow-ups finish. Later bundled sections re-morph on top.
// The drawer stays in loading mode (dimmed, clicks blocked - including
// checkout) until the caller ends the whole chain with setLoading(false);
// here only the skeleton row is dropped since real content is painted.
const earlyPaint = (sections) => {
    if (!sections || !sections[SECTION_ID]) return;

    try {
        morphSectionHtml(sections[SECTION_ID], 'cart-dynamic-content');

        if (footer_cart_drawer_template == 'cart' && sections[CART_SECTION_ID]) {
            morphSectionHtml(sections[CART_SECTION_ID], 'main-cart-dynamic-content');
        }

        setLoading(true, false);
        bindForms();
    }
    catch (error) {
        console.error(error);
    }
};



/*  default functions   */

const applyDiscounts = (discount_code) => {
    // Accepts a single code or a comma-separated list ("CODE1,CODE2");
    // entries are trimmed and empty ones are dropped.
    const codes = parseDiscountCodes(discount_code);

    if (codes.length === 0) return Promise.resolve();

    return cartPost('cart/update.js', { discount: codes.join(',') });
};

const addToCart = async (input) => {
    // Optimistic UI: open the drawer immediately, morph content on arrival.
    showCart();
    setLoading(true, true);

    try {
        await qlEnsureArm();
        const added = await cartPost('cart/add.js', withSections(input));
        earlyPaint(added.sections);

        // Single state fetch that drives all follow-up decisions.
        let cart = await getCartState();
        if (!cart) throw new Error('Unable to fetch cart state');

        const gift = typeof input.get === 'function' ? input.get('properties[_gift]') : null;
        const gift_selling_plan = typeof input.get === 'function' ? input.get('properties[_gift_selling_plan]') : null;
        const form_discount = typeof input.get === 'function' ? input.get('properties[_discount_code]') : null;

        let sections = added.sections || null;

        // Product gift (addProductGift semantics): add once, never duplicate.
        // Skeleton row signals the incoming gift while it loads.
        if (gift) {
            const alreadyAdded = cart.items.some(item =>
                item.properties && item.properties['_product_gift'] == gift
            );

            if (!alreadyAdded) {
                setLoading(true, true);
                const giftItem = {
                    id: gift,
                    properties: { _product_gift: gift },
                    quantity: 1
                };
                if (gift_selling_plan) giftItem.selling_plan = gift_selling_plan;
                const giftRes = await cartPost('cart/add.js', withSections({ items: [giftItem] }));
                cart.item_count += 1;
                if (giftRes.sections) {
                    sections = giftRes.sections;
                    earlyPaint(sections);
                }
            }
        }

        // Form-level and site-wide discounts merged into one update.js call;
        // its response (post-discount totals) drives the gift threshold check.
        const codes = [
            ...parseDiscountCodes(form_discount),
            ...parseDiscountCodes(siteDiscount())
        ];

        if (codes.length > 0) {
            const res = await cartPost('cart/update.js', withSections({ discount: withAppliedCodes(cart, codes).join(',') }));
            cart = res;
            sections = res.sections || sections;
            earlyPaint(res.sections);
        }

        const ops = computeGiftOps(cart);
        Object.assign(ops.gift_updating, computeOrphanGiftOps(cart));
        if (ops.gifts_adding.length > 0) {
            setLoading(true, true);
        }

        const result = await finishMutations(cart, ops, sections);

        setLoading(false);
        dispatchComplete('addToCart', result);
    }
    catch (error) {
        setLoading(false);
        console.error('Error cart adding:', error);
    }
};

const addToCartJson = async (input) => {
    showCart();
    setLoading(true, true);

    try {
        await qlEnsureArm();
        const added = await cartPost('cart/add.js', withSections({ items: input }));
        earlyPaint(added.sections);

        let cart = await getCartState();
        if (!cart) throw new Error('Unable to fetch cart state');

        const codes = parseDiscountCodes(siteDiscount());

        let sections = added.sections || null;
        if (codes.length > 0) {
            const res = await cartPost('cart/update.js', withSections({ discount: withAppliedCodes(cart, codes).join(',') }));
            cart = res;
            sections = res.sections || sections;
            earlyPaint(res.sections);
        }

        const ops = computeGiftOps(cart);
        Object.assign(ops.gift_updating, computeOrphanGiftOps(cart));
        if (ops.gifts_adding.length > 0) {
            setLoading(true, true);
        }

        const result = await finishMutations(cart, ops, sections);

        setLoading(false);
        dispatchComplete('addToCartJson', result);
    }
    catch (error) {
        setLoading(false);
        console.error('Error cart adding:', error);
    }
};

// Guard against a "free-only" cart: when the qualifying paid product is removed,
// its auto-added gift can linger, leaving item_count > 0 with total_price 0.
// A cart that holds items but has zero value must be emptied entirely.
const clearCartIfOnlyFreeItems = async () => {
    const cart = await getCartState();
    if (cart && cart.item_count > 0 && cart.total_price === 0) {
        await clearCart();
        return true;
    }
    return false;
};

const changeCart = async (input) => {
    setLoading(true);

    // Removing the insurance line by hand counts as switching the toggle off.
    if (typeof input.get === 'function' && Number(input.get('quantity')) === 0) {
        const insuranceKey = document.querySelector('#cart-dynamic-content input#insurance')?.dataset.lineKey;
        if (insuranceKey && input.get('id') === insuranceKey) {
            setInsuranceDeclined(true);
        }
    }

    try {
        // change.js returns the full cart JSON plus rendered sections in one
        // round-trip - typically the only request of the whole flow.
        const res = await cartPost('cart/change.js', withSections(input));
        earlyPaint(res.sections);

        // Free-only cleanup from the response already in hand: if only
        // zero-value items (and shipping insurance) remain, wipe the cart and
        // stop the normal flow.
        if (res.item_count > 0 && (res.total_price === 0 || !hasPaidProducts(res))) {
            const cleared = await cartPost('cart/clear.js', withSections({}));
            setLoading(false);
            dispatchComplete('clearCart', { cart: cleared, sections: cleared.sections });
            return;
        }

        const ops = computeGiftOps(res);
        Object.assign(ops.gift_updating, computeOrphanGiftOps(res));
        if (ops.gifts_adding.length > 0) {
            setLoading(true, true);
        }

        const result = await finishMutations(res, ops, res.sections);

        setLoading(false);

        if (typeof syncCart === 'function') {
            // syncCart may mutate the cart, so drop the pre-fetched sections
            // and let the reload fetch a fresh render.
            await syncCart(input);
            dispatchComplete('syncCart', {});
        }
        else {
            dispatchComplete('changeCart', result);
        }
    }
    catch (error) {
        setLoading(false);
        console.error('Error cart changing:', error);
    }
};

const clearCart = () => {
    return cartPost('cart/clear.js', withSections({}))
        .then(cart => {
            dispatchComplete('clearCart', { cart, sections: cart.sections });
        })
        .catch(error => {
            console.error('Error clearing cart:', error);
        });
}

const getCartState = () => {
    return fetch((window.Shopify?.routes?.root || '/') + 'cart.js', { priority: 'high' })
            .then(response => response.json())
            .catch(error => {
                console.error('Error fetching cart:', error);
                return null;
            });
}



/*  special functions   */

// Shipping insurance is on by default (theme setting "Cart drawer settings"):
// a cart with paid products gets the insurance line of its price tier unless
// the shopper switched the toggle off. That choice lasts until the cart is
// emptied.
const INSURANCE_DECLINED_KEY = 'cart_insurance_declined';

const isInsuranceDeclined = () => {
    try {
        return localStorage.getItem(INSURANCE_DECLINED_KEY) === '1';
    } catch (error) {
        return false;
    }
};

const setInsuranceDeclined = (declined) => {
    try {
        if (declined) localStorage.setItem(INSURANCE_DECLINED_KEY, '1');
        else localStorage.removeItem(INSURANCE_DECLINED_KEY);
    } catch (error) {}
};

const isInsuranceItem = (item) => /shipping insurance/i.test(item.title || '');

const hasPaidProducts = (cart) => {
    return (cart.items || []).some(item => item.final_line_price > 0 && !isInsuranceItem(item));
};

// Reads the server-rendered drawer (see get-cart-global-data): adds the
// insurance line, moves it to the current tier, or wipes a cart that holds
// nothing but insurance and free items.
let insuranceSyncing = false;

const ensureInsurance = async () => {
    const content = document.getElementById('cart-dynamic-content');
    if (!content || insuranceSyncing) return;

    const checkbox = content.querySelector('input[type="checkbox"]#insurance');

    if (!checkbox) {
        setInsuranceDeclined(false);
        return;
    }

    const lineVariant = checkbox.dataset.lineVariant;
    const targetVariant = checkbox.form?.querySelector('#insurance_id')?.value;
    const hasProducts = checkbox.dataset.hasProducts === 'true';
    const defaultOn = checkbox.dataset.defaultOn === 'true';

    let request = null;

    if (!hasProducts) {
        if (lineVariant) request = ['cart/clear.js', {}, 'clearCart'];
    }
    else if (!targetVariant) {
        return;
    }
    else if (!lineVariant) {
        if (defaultOn && !isInsuranceDeclined()) {
            request = ['cart/update.js', { updates: { [targetVariant]: 1 } }, 'insurance'];
        }
    }
    else if (lineVariant !== targetVariant) {
        request = ['cart/update.js', { updates: { [lineVariant]: 0, [targetVariant]: 1 } }, 'insurance'];
    }

    if (!request) return;

    const [path, body] = request;
    let source = request[2];

    insuranceSyncing = true;
    setLoading(true);

    try {
        let res = await cartPost(path, withSections(body));

        // The drawer markup can be stale: the products may have been removed while
        // this request was in flight (fast removal, another tab). Never leave the
        // insurance line alone in the cart.
        if (source === 'insurance' && res.item_count > 0 && !hasPaidProducts(res)) {
            res = await cartPost('cart/clear.js', withSections({}));
            source = 'clearCart';
        }

        dispatchComplete(source, { cart: res, sections: res.sections });
    }
    catch (error) {
        console.error('Error syncing insurance:', error);
    }
    finally {
        insuranceSyncing = false;
        setLoading(false);
    }
};

const toogleInsurance = () => {
    document.querySelectorAll('form[action$="/cart/add"]:has(input[type="checkbox"]#insurance)').forEach((form) => {
        const checkbox = form.querySelector('input[type="checkbox"]#insurance');

        if (!checkbox) return;

        checkbox.addEventListener('change', () => {
            setInsuranceDeclined(!checkbox.checked);

            getCartState().then(cart => {
                const insuranceItem = cart.items.find(item => item.title.includes('Shipping Insurance'));

                if(insuranceItem)
                {
                    const formData = new FormData();
                    formData.set('id', insuranceItem.id);
                    formData.set('quantity', 0);

                    changeCart(formData)
                    .then((cart) => {
                        if (checkbox.checked) {
                            const formData = new FormData(form);
                            addToCart(formData);
                        }
                    });
                }
                else {
                    const formData = new FormData(form);
                    if (checkbox.checked) {
                        addToCart(formData);
                    }
                }
            });
        });
    });
};

// Public API kept behavior-compatible for external callers: dispatches its
// own addToCartMany/updateCartMany events. Internal add/change flows use
// computeGiftOps + finishMutations instead.
const toogleGift = async () => {
    const cart = await getCartState();
    if (!cart) return;

    const { gifts_adding, gift_updating } = computeGiftOps(cart);

    if (gifts_adding.length > 0) {
        await addToCartMany(gifts_adding);
    }

    if (Object.keys(gift_updating).length > 0) {
        await updateCartMany(gift_updating);
    }
};

const addProductGift = async (input) => {
    // Only forms carrying both properties trigger the product gift (see n-purchase-form-landing.js).
    if (!input || typeof input.get !== 'function') return;

    const gift = input.get('properties[_gift]');
    const gift_selling_plan = input.get('properties[_gift_selling_plan]');
    const discount_code = input.get('properties[_discount_code]');

    const cart = await getCartState();
    if (!cart) return;

    if(gift) {
        // Add the gift once — do not duplicate it on repeated add-to-cart calls.
        const alreadyAdded = cart.items.some(item =>
            item.properties && item.properties['_product_gift'] == gift
        );

        if (!alreadyAdded) {
            const giftItem = {
                id: gift,
                properties: {
                    _product_gift: gift
                },
                quantity: 1
            };
            if (gift_selling_plan) giftItem.selling_plan = gift_selling_plan;
            await addToCartMany([giftItem]);
        }
    }

    if(discount_code) {
        // Apply the accompanying discount code.
        await applyDiscounts(discount_code);
    }
};

const updateCart = async (input) => {
    return cartPost('cart/update.js', input)
        .catch((error) => {
            console.error('Error cart updating:', error);
            return null;
        });
};

const addToCartMany = (input) => {
    return cartPost('cart/add.js', { items: input })
        .then(() => {
            dispatchComplete('addToCartMany');
        })
        .catch((error) => {
            console.error('Error cart adding:', error);
        });
};

const updateCartMany = (updates) => {
    return cartPost('cart/update.js', { updates })
        .then(() => {
            dispatchComplete('updateCartMany');
        })
        .catch((error) => {
            console.error('Error updating cart:', error);
        });
};

window.CartDrawer = {
    open: showCart,
    applyDiscounts,
    toogleGift,
    addProductGift,
    addToCartJson,
    getCartState,
    refreshDrawer
};
