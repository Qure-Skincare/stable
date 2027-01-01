const click_cart_upsell_event = (upsell_item_id, upsell_item_name) => {
    const event = new CustomEvent('datalayer.pushCustomEvent', {
        detail: {
            event: 'click_cart_upsell',
            url: window.location.pathname,
            upsell_item_id: upsell_item_id,
            upsell_item_name: upsell_item_name,
            unix_time: Math.floor(Date.now() / 1000)
        }
    });

    document.dispatchEvent(event);
}

const purchase_form_landing_event = (target, element, product_variant_id) => {

    const event = new CustomEvent('datalayer.pushCustomEvent', {
        detail: {
            event: 'purchase-form-landing',
            url: window.location.pathname,
            product_variant_id: product_variant_id,
            product_category: document.querySelector('.' + target + ' .variant__input:checked')?.dataset.name,
            product_name: element.getAttribute("data-product-name"),
            product_type: element.getAttribute("data-product-type"),
            product_price: element.getAttribute("data-product-price"),
            preselected: element.getAttribute("data-preselected"),
            product_selling_plan: document.querySelector('.' + target + ' input[name="selling_plan"]')?.disabled ? '0' : document.querySelector('.' + target + ' input[name="selling_plan"]')?.value,
            unix_time: Math.floor(Date.now() / 1000)
        }
    });

    //skip default position of the form
    if(event.detail.product_category === undefined) return;

    document.dispatchEvent(event);
}

const purchase_form_event = (target, element, product_variant_id) => {

    const event = new CustomEvent('datalayer.pushCustomEvent', {
        detail: {
            event: 'purchase-form',
            url: window.location.pathname,
            product_variant_id: product_variant_id,
            product_category: document.querySelector('.' + target + ' .bundle__input:checked')?.dataset.name,
            product_name: element.getAttribute("data-product-name"),
            product_type: element.getAttribute("data-product-type"),
            product_price: element.getAttribute("data-product-price"),
            preselected: element.getAttribute("data-preselected"),
            unix_time: Math.floor(Date.now() / 1000)
        }
    });

    //skip default position of the form
    if(event.detail.product_category === undefined) return;

    document.dispatchEvent(event);
}


document.addEventListener('datalayer.pushCustomEvent', (event) => {
    // Defensive init: this listener can fire before the GTM bootstrap (which
    // creates window.dataLayer) has run — e.g. a purchase-form event dispatched
    // right after LCP while the GTM inline script is still deferred in the sapp
    // queue. Using the canonical `dataLayer || []` pattern buffers the event so
    // GTM picks it up once it loads, instead of throwing on an undefined array.
    (window.dataLayer = window.dataLayer || []).push(event.detail);
});

/*  buy_click: a real press of a main purchase button  */

// Only watches: the listener never touches the click, and the event is pushed after the next
// paint, so adding to the cart or leaving for the checkout does not wait for it.
(() => {
    // Offers next to the main purchase: cart upsells, the popup after Buy Now, "best with" and product tiles.
    const SECONDARY = '#cartCanvas, #main-cart-dynamic-content, #upsellPopup, .hero-product__best-with, .c-product-tile';
    const REPEAT_MS = 1000;

    // Variant ids behind the pressed button, main product first. Empty: not a purchase button.
    const get_variant_ids = (target) => {
        const button = target.closest?.('button, a');
        if (!button || button.disabled || button.closest(SECONDARY)) return [];

        if (button.matches('.c-order-button [data-cart-items]')) {
            return JSON.parse(button.dataset.cartItems).map(item => item.id);
        }

        let form = button.type === 'submit' ? button.form : null;

        // The sticky bar with a variant selector submits the landing purchase form.
        if (button.matches('.add-cart-sticky-button')) {
            form = document.querySelector('.purchase-form-wrapper form[data-static="true"]');
            if (form?.querySelector('.add-cart-button')?.disabled) return [];
        }

        if (form?.matches('form[action$="/cart/add"]')) return [new FormData(form).get('id')];

        // Forms whose own script knows the variant (n-form-inside, n-form-inside-mask).
        if (form?.matches('[data-buy-form]')) {
            return [form.dataset.variantId || document.querySelector('.qure__variant-item input:checked')?.dataset.variantId];
        }

        return [];
    };

    const get_product_id = (variant_id) => {
        // The purchase forms can load their cards later, without the product data script.
        const card = document.querySelector('[data-product_id][data-product_variant_id="' + CSS.escape(variant_id) + '"]');
        if (card) return card.dataset.product_id;

        const product = Object.values(window.get_products_data || {}).find(({ variant_id: first, variants }) =>
            [first, ...Object.values(variants || {})].some(id => String(id) === variant_id)
        );
        return product ? String(product.id) : '';
    };

    const get_cookie = (name) => {
        const match = document.cookie.match('(?:^|; )' + name + '=([^;]*)');
        return match ? decodeURIComponent(match[1]) : null;
    };

    // The theme's cookie banner (n-cookies.js) and Shopify's Customer Privacy API.
    // null: Shopify's answer is not known yet.
    const is_analytics_allowed = () => {
        if (navigator.globalPrivacyControl || get_cookie('qure_cookie_consent') === 'false') return false;
        const settings = get_cookie('qure_cookie_settings');
        if (settings && JSON.parse(settings).performance !== true) return false;
        return window.Shopify?.customerPrivacy?.analyticsProcessingAllowed?.() ?? null;
    };

    const push = (detail) => {
        // The id the cart drawer writes on the order as _ql_split; empty when the visitor has none.
        detail.ql_split = window.qlSplit?.().id || '';
        document.dispatchEvent(new CustomEvent('datalayer.pushCustomEvent', { detail }));
    };

    // A press right after the page opens can come before Shopify's answer: it waits for it, 10 seconds at most.
    const RETRY_MS = 250;
    let waiting = [];
    let retries = 0;
    let timer = 0;

    const flush = () => {
        clearTimeout(timer);
        if (!waiting.length) return;
        try {
            const allowed = is_analytics_allowed();
            if (allowed === null && retries < 10000 / RETRY_MS) {
                // Shopify may not load the answer by itself; its loader can arrive later than this script.
                if (retries % 4 === 0) window.Shopify?.loadFeatures?.([{ name: 'consent-tracking-api', version: '0.1' }], flush);
                retries += 1;
                timer = setTimeout(flush, RETRY_MS);
                return;
            }
            retries = 0;
            const details = waiting.splice(0);
            if (allowed) details.forEach(push);
        } catch (error) {
            waiting = [];
            console.error('buy_click:', error);
        }
    };

    let last = { variant_id: '', time: -REPEAT_MS };

    // On window in the capture phase: some purchase scripts stop the click on document.
    window.addEventListener('click', (event) => {
        try {
            if (!event.isTrusted) return;

            const variant_ids = get_variant_ids(event.target).filter(Boolean).map(String);
            if (!variant_ids.length) return;

            const variant_id = variant_ids.join(',');
            const product_ids = event.target.closest('[data-product-ids]')?.dataset.productIds;
            const repeated = variant_id === last.variant_id && event.timeStamp - last.time < REPEAT_MS;
            last = { variant_id, time: event.timeStamp };
            if (repeated) return;

            waiting.push({
                event: 'buy_click',
                ql_split: '',
                product_id: product_ids || variant_ids.map(get_product_id).join(','),
                variant_id,
                timestamp: Date.now(),
                page_path: window.location.pathname
            });
            requestAnimationFrame(() => setTimeout(flush, 0));
        } catch (error) {
            console.error('buy_click:', error);
        }
    }, { capture: true, passive: true });

    // The press leads to another page: send before it is gone.
    window.addEventListener('pagehide', flush);
})();
