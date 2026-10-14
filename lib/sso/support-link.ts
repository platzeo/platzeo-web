/**
 * Where the admin's "Support" link goes: a page on the helpdesk that starts
 * the sign-in with the Platzeo account straight away (it needs the
 * helpdesk's own CSRF token, so it has to run there). The page is
 * /opt/zammad/local/platzeo-theme/sso.html on the helpdesk VM.
 */
export const SUPPORT_SSO_URL = "https://support.platzeo.de/assets/platzeo/sso.html";
