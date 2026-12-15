'use strict';

// Bump when the data used or purpose changes so prior consent stops applying.
const PROMOTION_CONSENT_NOTICE_VERSION = 'v1';

function hasCurrentPromotionConsent(consent) {
    return consent?.enabled === true &&
        consent.noticeVersion === PROMOTION_CONSENT_NOTICE_VERSION;
}

module.exports = {
    PROMOTION_CONSENT_NOTICE_VERSION,
    hasCurrentPromotionConsent
};
