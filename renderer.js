let accounts = [];
let restoringSelectedAccount = false;
// the starred account the launcher opens on (resource_versions.json); null when none is starred
const PREFERRED_ACCOUNT = 'preferred_account';
let preferredAccountId = null;
// launchProxy on an account that means start direct; same value as libs/start-options.js DIRECT_PROXY
const DIRECT_PROXY = 'none';
// an account whose saved proxy was removed from the list (libs/proxy-choices.js MISSING_PROXY)
const MISSING_PROXY = 'missing';
// the profile new accounts start with, and the one shown with no account (resource_versions.json)
const DEFAULT_PROFILE_KEY = 'default_profile';
// saved proxies as last drawn in the proxy menu, for the account rows' setup line
let knownProxies = [];
let iii = null;
let lastAccountsReadError = null;
let accountInfoReturnFocus = null;
let latestClientVersion = null;
let cleanupAccountsDropdownListeners = null;

const DEFAULT_CLIENT_RAM = '1g';
const CLIENT_CHANNEL = 'client_channel';
let clientChannel = 'stable';
let channelSwitching = false;
let nightlyNotice = null;
let launcherInitialized = false;
let authUiReady = false;
let mockAuthEnabled = false;
let apiAuthEnabled = false;
let currentSessionEmail = '';
let refreshRemoteStart = null;
let refreshBackgroundSetting = null;
let remoteStartAsking = false;

function authAvailable() {
    return mockAuthEnabled || apiAuthEnabled;
}

function $(id) {
    return document.getElementById(id);
}

function toggleClass(element, className, shouldAdd) {
    if (!element) return;
    if (shouldAdd) {
        element.classList.add(className);
    } else {
        element.classList.remove(className);
    }
}

function setButtonLoading(button, isLoading, loadingText) {
    if (!button) return;
    if (isLoading) {
        if (!button.dataset.originalText) {
            button.dataset.originalText = button.textContent;
        }
        if (loadingText) {
            button.textContent = loadingText;
        }
        button.disabled = true;
    } else {
        if (button.dataset.originalText) {
            button.textContent = button.dataset.originalText;
            delete button.dataset.originalText;
        }
        button.disabled = false;
    }
}

function setAuthError(message, elementId = 'auth-error', isSuccess = false) {
    const element = $(elementId);
    if (!element) return;
    element.textContent = message || '';
    toggleClass(element, 'success', Boolean(isSuccess && message));
}

const PASSWORD_MIN_LENGTH = 8;
const PASSWORD_MAX_BYTES = 72;
const EYE_ICON =
    '<svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"></path><circle cx="12" cy="12" r="3"></circle></svg>';
const EYE_OFF_ICON =
    '<svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.6 5.1A10.9 10.9 0 0 1 12 5c6.5 0 10 7 10 7a17.6 17.6 0 0 1-2.6 3.6M6.6 6.6C3.9 8.4 2 12 2 12s3.5 7 10 7a9.7 9.7 0 0 0 5.4-1.6"></path><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"></path><path d="M2 2l20 20"></path></svg>';

function passwordLengthProblem(password) {
    if (password.length < PASSWORD_MIN_LENGTH) return 'short';
    if (new TextEncoder().encode(password).length > PASSWORD_MAX_BYTES) return 'long';
    return null;
}

function setPasswordVisible(input, button, visible) {
    input.type = visible ? 'text' : 'password';
    button.innerHTML = visible ? EYE_OFF_ICON : EYE_ICON;
    const label = visible ? 'Hide password' : 'Show password';
    button.setAttribute('aria-label', label);
    button.setAttribute('aria-pressed', visible ? 'true' : 'false');
    button.title = label;
}

function setupPasswordToggles() {
    document.querySelectorAll('.auth-form input[type="password"]').forEach((input) => {
        const wrapper = document.createElement('div');
        wrapper.className = 'password-field';
        input.parentNode.insertBefore(wrapper, input);
        wrapper.appendChild(input);
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'password-toggle';
        wrapper.appendChild(button);
        setPasswordVisible(input, button, false);
        button.addEventListener('click', () => {
            setPasswordVisible(input, button, input.type === 'password');
            input.focus();
        });
        input.form?.addEventListener('reset', () => setPasswordVisible(input, button, false));
    });
}

function setHint(element, text, state) {
    if (!element) return;
    element.textContent = text;
    toggleClass(element, 'is-error', state === 'error');
    toggleClass(element, 'is-ok', state === 'ok');
}

function updateSignupPasswordChecks() {
    const passwordInput = $('signup-password');
    const confirmInput = $('signup-confirm-password');
    if (!passwordInput || !confirmInput) return;
    const password = passwordInput.value;
    const confirmPassword = confirmInput.value;
    const problem = password ? passwordLengthProblem(password) : null;
    const hint = $('signup-password-hint');
    if (!password) {
        setHint(hint, 'At least 8 characters.', null);
    } else if (problem === 'short') {
        const missing = PASSWORD_MIN_LENGTH - password.length;
        setHint(hint, `${missing} more character${missing === 1 ? '' : 's'} needed (at least 8).`, 'error');
    } else if (problem === 'long') {
        setHint(hint, 'Too long. Use at most 72 characters.', 'error');
    } else {
        setHint(hint, 'Password length looks good.', 'ok');
    }
    passwordInput.setAttribute('aria-invalid', problem ? 'true' : 'false');

    const confirmHint = $('signup-confirm-hint');
    const mismatch = Boolean(confirmPassword) && confirmPassword !== password;
    if (!confirmPassword) setHint(confirmHint, '', null);
    else if (mismatch) setHint(confirmHint, "Passwords don't match yet.", 'error');
    else setHint(confirmHint, 'Passwords match.', 'ok');
    confirmInput.setAttribute('aria-invalid', mismatch ? 'true' : 'false');
}

function setActiveAuthTab(target) {
    const signinTab = $('auth-tab-signin');
    const signupTab = $('auth-tab-signup');
    const signinForm = $('signin-form');
    const signupForm = $('signup-form');
    const isSignin = target === 'signin';

    toggleClass(signinTab, 'active', isSignin);
    toggleClass(signupTab, 'active', !isSignin);
    if (signinTab) signinTab.setAttribute('aria-selected', isSignin ? 'true' : 'false');
    if (signupTab) signupTab.setAttribute('aria-selected', isSignin ? 'false' : 'true');
    toggleClass(signinForm, 'auth-hidden', !isSignin);
    toggleClass(signupForm, 'auth-hidden', isSignin);
    const subtitle = $('auth-subtitle');
    if (subtitle) {
        subtitle.textContent = isSignin ? 'Sign in to your Microbot account' : 'Create your Microbot account';
    }
    toggleClass($('auth-resend'), 'auth-hidden', true);
    setAuthError('');
}

function authModalDismissible() {
    return !mockAuthEnabled;
}

function onAuthModalKeydown(event) {
    if (event.key === 'Escape' && authModalDismissible()) {
        hideAuthModal();
    }
}

let browserSignInPending = false;
let browserSignInAttempt = 0;

function setBrowserSignInPending(pending) {
    browserSignInPending = pending;
    const button = $('browser-signin-submit');
    if (button) {
        button.disabled = pending;
        button.textContent = pending ? 'Waiting for your browser...' : 'Sign in with Discord';
    }
    const hint = $('browser-signin-hint');
    if (hint) {
        hint.textContent = pending
            ? 'Finish in the browser tab that just opened, then come back here.'
            : 'Opens your browser. New players can sign up there with Discord while sign-ups are open.';
    }
    if (!pending) showBrowserSignInUrl('');
    toggleClass($('browser-signin-cancel'), 'auth-hidden', !pending);
    toggleClass($('auth-use-password'), 'auth-hidden', pending);
}

function showBrowserSignInUrl(url) {
    const element = $('browser-signin-url');
    if (!element) return;
    element.textContent = url || '';
    toggleClass(element, 'auth-hidden', !url);
    toggleClass($('browser-signin-link-hint'), 'auth-hidden', !url);
}

function revealBrowserSignInLink() {
    setTimeout(async () => {
        if (!browserSignInPending) return;
        try {
            const result = await window.electron.auth.browserSigninLink?.();
            if (browserSignInPending && result?.url) showBrowserSignInUrl(result.url);
        } catch (error) {
            showBrowserSignInUrl('');
        }
    }, 2000);
}

function showSignInView(view) {
    const browser = apiAuthEnabled && view !== 'password';
    toggleClass($('browser-signin'), 'auth-hidden', !browser);
    toggleClass($('password-signin'), 'auth-hidden', browser);
    toggleClass($('auth-use-browser'), 'auth-hidden', !apiAuthEnabled);
    toggleClass($('auth-tab-signup'), 'auth-hidden', apiAuthEnabled);
    toggleClass($('auth-tabs'), 'auth-hidden', apiAuthEnabled);
    setActiveAuthTab('signin');
    showBrowserSignInUrl('');
    setTimeout(() => (browser ? $('browser-signin-submit') : $('signin-email'))?.focus(), 0);
}

function showAuthModal() {
    const modal = $('auth-modal');
    if (!modal) return;
    modal.classList.remove('auth-hidden');
    $('signin-form')?.reset();
    $('signup-form')?.reset();
    toggleClass($('auth-forgot'), 'auth-hidden', !apiAuthEnabled);
    toggleClass($('auth-dismiss'), 'auth-hidden', !authModalDismissible());
    document.addEventListener('keydown', onAuthModalKeydown);
    setBrowserSignInPending(false);
    showSignInView('browser');
}

function hideAuthModal() {
    const modal = $('auth-modal');
    if (!modal) return;
    modal.classList.add('auth-hidden');
    document.removeEventListener('keydown', onAuthModalKeydown);
    setAuthError('');
    if (browserSignInPending) {
        browserSignInAttempt += 1;
        window.electron.auth.cancelBrowserSignin?.();
    }
}

async function handleBrowserSignIn() {
    if (browserSignInPending || !apiAuthEnabled) return;
    const attempt = ++browserSignInAttempt;
    setAuthError('');
    showBrowserSignInUrl('');
    setBrowserSignInPending(true);
    revealBrowserSignInLink();
    try {
        const result = await window.electron.auth.browserSignin();
        if (attempt !== browserSignInAttempt) return;
        if (result?.success) {
            await refreshAuthStatus();
            offerRemoteStart();
        } else if (!result?.cancelled) {
            setAuthError(result?.error || 'Unable to sign in');
        }
    } catch (error) {
        if (attempt === browserSignInAttempt) setAuthError(error?.message || 'Unable to sign in');
    } finally {
        if (attempt === browserSignInAttempt) setBrowserSignInPending(false);
    }
}

function cancelBrowserSignIn() {
    window.electron.auth.cancelBrowserSignin?.();
}

function onAccountInfoKeydown(event) {
    if (event.key !== 'Escape') return;
    event.stopImmediatePropagation();
    hideAccountInfo();
}

function showAccountInfo() {
    const modal = $('account-info-modal');
    if (!modal) return;
    toggleClass($('account-info-create'), 'auth-hidden', Boolean(currentSessionEmail) || !authAvailable());
    const createButton = $('account-info-create');
    if (createButton) createButton.textContent = apiAuthEnabled ? 'Sign in with Discord' : 'Create a free account';
    accountInfoReturnFocus = document.activeElement;
    modal.classList.remove('auth-hidden');
    window.addEventListener('keydown', onAccountInfoKeydown, true);
    setTimeout(() => $('account-info-close')?.focus(), 0);
}

function hideAccountInfo() {
    $('account-info-modal')?.classList.add('auth-hidden');
    window.removeEventListener('keydown', onAccountInfoKeydown, true);
    const returnFocus = accountInfoReturnFocus;
    accountInfoReturnFocus = null;
    if (returnFocus?.isConnected) returnFocus.focus();
}

function showCreateAccountFromInfo() {
    hideAccountInfo();
    if ($('auth-modal')?.classList.contains('auth-hidden')) showAuthModal();
    if (apiAuthEnabled) {
        showSignInView('browser');
        handleBrowserSignIn();
        return;
    }
    setActiveAuthTab('signup');
    setTimeout(() => $('signup-email')?.focus(), 0);
}

function showChangePasswordModal() {
    if (!mockAuthEnabled) return;
    const modal = $('change-password-modal');
    if (!modal) return;
    $('change-password-form')?.reset();
    setAuthError('', 'change-password-error');
    modal.classList.remove('auth-hidden');
    const input = $('current-password-input');
    if (input) {
        setTimeout(() => input.focus(), 0);
    }
}

function hideChangePasswordModal() {
    const modal = $('change-password-modal');
    if (!modal) return;
    modal.classList.add('auth-hidden');
    setAuthError('', 'change-password-error');
}

const ACCOUNT_ICON =
    '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"></circle><path d="M4 21a8 8 0 0 1 16 0"></path></svg>';

function updateSessionEmail(email) {
    currentSessionEmail = email || '';
    const sessionContainer = $('user-session');
    const emailLabel = $('session-email');
    if (!sessionContainer || !emailLabel) return;
    const signedIn = Boolean(currentSessionEmail);
    toggleClass(sessionContainer, 'hidden', !authAvailable() || (mockAuthEnabled && !signedIn));
    toggleClass(sessionContainer, 'signed-in', signedIn);
    toggleClass(sessionContainer, 'account-card--quiet', !signedIn);
    emailLabel.textContent = signedIn ? currentSessionEmail : 'Microbot account (optional)';
    emailLabel.title = signedIn ? currentSessionEmail : '';
    const hint = $('session-hint');
    if (hint) hint.textContent = signedIn ? 'Microbot account' : 'Sign in or create a free account';
    const avatar = $('account-avatar');
    if (avatar) {
        if (signedIn) avatar.textContent = currentSessionEmail.charAt(0).toUpperCase();
        else avatar.innerHTML = ACCOUNT_ICON;
    }
    toggleClass($('signin-btn'), 'hidden', signedIn);
    toggleClass($('signout-btn'), 'hidden', !signedIn);
    toggleClass($('change-password-btn'), 'hidden', !signedIn || !mockAuthEnabled);
    if (!signedIn) toggleClass($('remote-start-row'), 'hidden', true);
    refreshRemoteStart?.();
    refreshAccountDashboardSwitch();
}

function signinEmail() {
    return $('signin-email')?.value?.trim() || '';
}

async function handleResendVerification() {
    const email = signinEmail();
    const button = $('auth-resend');
    setButtonLoading(button, true, 'Sending...');
    try {
        const result = await window.electron.auth.resendVerification({ email });
        if (result?.success) {
            setAuthError(`We sent a new verification link to ${email}.`, 'auth-error', true);
        } else {
            setAuthError(result?.error || 'Could not send the verification email.');
        }
    } catch (error) {
        setAuthError(error?.message || 'Could not send the verification email.');
    } finally {
        setButtonLoading(button, false);
    }
}

async function handleForgotPassword() {
    const email = signinEmail();
    if (!email) {
        setAuthError('Enter your email above, then click "Forgot password?" again.');
        $('signin-email')?.focus();
        return;
    }
    const button = $('auth-forgot');
    setButtonLoading(button, true, 'Sending...');
    try {
        const result = await window.electron.auth.requestPasswordReset({ email });
        if (result?.success) {
            setAuthError(
                `If an account exists for ${email}, we sent a password reset link. It expires in 15 minutes.`,
                'auth-error',
                true
            );
        } else {
            setAuthError(result?.error || 'Could not send the reset email.');
        }
    } catch (error) {
        setAuthError(error?.message || 'Could not send the reset email.');
    } finally {
        setButtonLoading(button, false);
    }
}

async function handleSignIn(event) {
    event.preventDefault();
    if (!authAvailable()) {
        hideAuthModal();
        await ensureLauncherInitialized();
        return;
    }
    const email = $('signin-email')?.value?.trim();
    const password = $('signin-password')?.value || '';
    if (!email || !password) {
        setAuthError('Email and password are required');
        return;
    }
    setAuthError('');
    toggleClass($('auth-resend'), 'auth-hidden', true);
    const button = $('signin-submit');
    setButtonLoading(button, true, 'Signing In...');
    try {
        const result = await window.electron.auth.signin({ email, password });
        if (result?.success) {
            await refreshAuthStatus();
            offerRemoteStart();
        } else {
            setAuthError(result?.error || 'Unable to sign in');
            toggleClass($('auth-resend'), 'auth-hidden', result?.code !== 'unverified');
        }
    } catch (error) {
        setAuthError(error?.message || 'Unable to sign in');
    } finally {
        setButtonLoading(button, false);
    }
}

async function handleSignUp(event) {
    event.preventDefault();
    if (!authAvailable()) {
        hideAuthModal();
        await ensureLauncherInitialized();
        return;
    }
    const email = $('signup-email')?.value?.trim();
    const password = $('signup-password')?.value || '';
    if (!email || !password) {
        setAuthError('Email and password are required');
        return;
    }
    const lengthProblem = passwordLengthProblem(password);
    if (lengthProblem) {
        setAuthError(
            lengthProblem === 'short' ? 'Password must be at least 8 characters.' : 'Password must be at most 72 characters.'
        );
        return;
    }
    const confirmPassword = $('signup-confirm-password')?.value || '';
    if (password !== confirmPassword) {
        setAuthError('Passwords do not match.');
        return;
    }
    setAuthError('');
    const button = $('signup-submit');
    setButtonLoading(button, true, 'Creating Account...');
    try {
        const result = await window.electron.auth.signup({ email, password });
        if (result?.pendingVerification) {
            setActiveAuthTab('signin');
            $('signup-form')?.reset();
            const signinEmailInput = $('signin-email');
            if (signinEmailInput) signinEmailInput.value = email;
            setAuthError(
                result.verificationEmailSent
                    ? `Account created. We sent a verification link to ${email}. Verify your email, then sign in here.`
                    : `Account created, but we couldn't send the verification email. Click "Resend verification email" below.`,
                'auth-error',
                result.verificationEmailSent
            );
            toggleClass($('auth-resend'), 'auth-hidden', false);
        } else if (result?.success) {
            await refreshAuthStatus();
        } else {
            setAuthError(result?.error || 'Unable to create account');
        }
    } catch (error) {
        setAuthError(error?.message || 'Unable to create account');
    } finally {
        setButtonLoading(button, false);
    }
}

async function handleSignOut() {
    if (!authAvailable()) return;
    const button = $('signout-btn');
    setButtonLoading(button, true, 'Signing Out...');
    try {
        const result = await window.electron.auth.signout();
        if (result?.success) {
            await refreshAuthStatus();
        } else if (result?.error) {
            window.electron.errorAlert(result.error);
        }
    } catch (error) {
        window.electron.errorAlert(error?.message || 'Unable to sign out.');
    } finally {
        setButtonLoading(button, false);
        hideChangePasswordModal();
    }
}

async function handleChangePassword(event) {
    event.preventDefault();
    if (!mockAuthEnabled) return;
    const currentPassword = $('current-password-input')?.value || '';
    const newPassword = $('change-password-input')?.value || '';

    if (!currentPassword) {
        setAuthError('Current password is required.', 'change-password-error');
        return;
    }
    if (newPassword.length < 8) {
        setAuthError('New password must be at least 8 characters.', 'change-password-error');
        return;
    }
    setAuthError('', 'change-password-error');
    const button = $('change-password-submit');
    setButtonLoading(button, true, 'Saving...');
    try {
        const result = await window.electron.auth.changePassword({
            currentPassword,
            newPassword
        });
        if (result?.success) {
            $('change-password-form')?.reset();
            setAuthError('Password updated successfully.', 'change-password-error', true);
            setTimeout(() => {
                hideChangePasswordModal();
                setAuthError('', 'change-password-error');
            }, 1200);
        } else if (result?.error) {
            setAuthError(result.error, 'change-password-error');
        }
    } catch (error) {
        setAuthError(error?.message || 'Unable to change password.', 'change-password-error');
    } finally {
        setButtonLoading(button, false);
    }
}

function setupAuthUI() {
    if (authUiReady) return;
    authUiReady = true;
    $('signin-form')?.addEventListener('submit', handleSignIn);
    $('signup-form')?.addEventListener('submit', handleSignUp);
    setupPasswordToggles();
    $('signup-password')?.addEventListener('input', updateSignupPasswordChecks);
    $('signup-confirm-password')?.addEventListener('input', updateSignupPasswordChecks);
    $('signup-form')?.addEventListener('reset', () => setTimeout(updateSignupPasswordChecks, 0));
    $('auth-tab-signin')?.addEventListener('click', () => setActiveAuthTab('signin'));
    $('auth-tab-signup')?.addEventListener('click', () => setActiveAuthTab('signup'));
    $('signout-btn')?.addEventListener('click', handleSignOut);
    $('change-password-btn')?.addEventListener('click', showChangePasswordModal);
    $('change-password-cancel')?.addEventListener('click', hideChangePasswordModal);
    $('change-password-form')?.addEventListener('submit', handleChangePassword);
    $('signin-btn')?.addEventListener('click', showAuthModal);
    $('auth-dismiss')?.addEventListener('click', hideAuthModal);
    $('account-info-btn')?.addEventListener('click', showAccountInfo);
    $('auth-account-info')?.addEventListener('click', showAccountInfo);
    $('account-info-close')?.addEventListener('click', hideAccountInfo);
    $('account-info-create')?.addEventListener('click', showCreateAccountFromInfo);
    $('auth-resend')?.addEventListener('click', handleResendVerification);
    $('auth-forgot')?.addEventListener('click', handleForgotPassword);
    $('browser-signin-submit')?.addEventListener('click', handleBrowserSignIn);
    $('browser-signin-cancel')?.addEventListener('click', cancelBrowserSignIn);
    $('auth-use-password')?.addEventListener('click', () => showSignInView('password'));
    $('auth-use-browser')?.addEventListener('click', () => showSignInView('browser'));
    setActiveAuthTab('signin');
}

async function refreshAuthStatus() {
    let status = null;
    try {
        status = await window.electron.auth.status();
    } catch (error) {
        status = { authenticated: false, mock: false, api: false };
    }

    mockAuthEnabled = Boolean(status?.mock);
    apiAuthEnabled = Boolean(status?.api);

    if (mockAuthEnabled && !status?.authenticated) {
        showAuthModal();
        updateSessionEmail('');
        return;
    }

    hideAuthModal();
    if (!status?.authenticated) hideChangePasswordModal();
    updateSessionEmail(status?.authenticated ? status?.user?.email || '' : '');
    await ensureLauncherInitialized();
    updateEmbeddedPage();
    await syncFromMicrobot();
}

async function ensureLauncherInitialized() {
    if (launcherInitialized) return;
    launcherInitialized = true;
    await initializeLauncher();
}

/**
 * Properties object used for client versioning, etc.
 * @typedef {{client: string, launcher_html: string, launcher: string, version_pref: string}} MicrobotProperties
 */

async function openClient() {
    const version = await resolveLaunchVersion();
    if (!version) return;

    document.getElementById('loader-container').style.display = 'none';

    // Get the select element by its ID
    const selectElement = document.getElementById('character');

    // Get the selected value
    const selectedValue = selectElement.value;
    // a profile renamed or deleted since the last read changes the account's saved setup
    const latestAccounts = await safeReadAccounts();
    if (latestAccounts) accounts = latestAccounts;

    const selectedAccount = accounts?.find(
        (x) => x.accountId === selectedValue
    );
    if (selectedAccount) {
        const { proxy, ramPreference, hwidSpoof, launchAccount } = launchSetupFor(selectedAccount);
        if (!(await confirmMissingLaunchProxy(selectedAccount, proxy.proxyIp))) return;
        try {
            await recordClientUse(version);
            const launchResult = await window.electron.openClient(
                version,
                proxy,
                launchAccount,
                ramPreference,
                hwidSpoof
            );
            if (launchResult?.error) {
                window.electron.errorAlert(launchResult.error);
            }
        } catch (err) {
            window.electron.errorAlert(err?.message || String(err));
        }
    } else {
        showErrorToast('That account is no longer in the list. Pick it again or log in again.', {
            logs: false
        });
    }
}

window.electron.ipcRenderer.receive('progress', (event, data) => {
    if (data) {
        updateProgress(data.percent, data.status);
    }
});

let launcherUpdateState = null;
let launcherUpdateVersion = '';

window.electron.ipcRenderer.receive('launcher-update', (event, status) => {
    const banner = document.getElementById('launcher-update-banner');
    if (!banner) {
        return;
    }
    // A failed background check (offline, no feed) stays silent; only failures after the banner appeared show.
    if (status.state === 'error' && !launcherUpdateState) {
        return;
    }
    launcherUpdateState = status.state === 'error' && status.stage === 'install' ? 'install-error' : status.state;
    launcherUpdateVersion = status.version || launcherUpdateVersion;
    const percent = status.percent ?? 0;
    const [text, button] = {
        available: [`Launcher out of date (v${status.current})`, `Update to v${launcherUpdateVersion}`],
        downloading: [`Downloading v${launcherUpdateVersion}… ${percent}%`, 'Downloading'],
        ready: [`v${launcherUpdateVersion} is ready to install`, 'Restart now'],
        error: ['Launcher update failed', 'Retry'],
        'install-error': [
            `Could not restart to update. Quit the launcher and install v${launcherUpdateVersion} from themicrobot.com`,
            'Open download page'
        ]
    }[launcherUpdateState];
    banner.hidden = false;
    banner.dataset.state = status.state;
    // Hold screen-reader announcements until the download settles instead of reading every percent.
    banner.setAttribute('aria-busy', status.state === 'downloading');
    banner.style.setProperty('--progress', `${status.state === 'downloading' ? percent : 0}%`);
    document.getElementById('launcher-update-text').textContent = text;
    const btn = document.getElementById('launcher-update-btn');
    btn.textContent = button;
    btn.disabled = status.state === 'downloading';
});

document.getElementById('launcher-update-btn')?.addEventListener('click', (event) => {
    if (launcherUpdateState === 'install-error') {
        window.electron.openHelpLink('launcherDownload').catch(() => {});
    } else if (launcherUpdateState === 'ready') {
        const btn = event.currentTarget;
        launcherUpdateState = 'installing';
        btn.disabled = true;
        window.electron.ipcRenderer.invoke('launcher-update:install').catch(() => {
            launcherUpdateState = 'ready';
            btn.disabled = false;
        });
    } else if (launcherUpdateState === 'installing') {
        return;
    } else {
        launcherUpdateState = 'downloading';
        // Failures reach the banner through the 'error' status event.
        window.electron.ipcRenderer.invoke('launcher-update:download').catch(() => {});
    }
});

function updateProgress(percent, status) {
    const progressBar = document.getElementById('progress-bar');
    const statusText = document.getElementById('status');

    progressBar.style.width = percent + '%';
    progressBar.textContent = percent + '%';
    statusText.textContent = status;
}

function reportAccountsError(message) {
    if (!message) {
        return;
    }

    if (lastAccountsReadError === message) {
        window.electron?.logError?.(message);
        return;
    }

    lastAccountsReadError = message;
    window.electron?.errorAlert?.(message);
}

async function safeReadAccounts(completeFirst = true) {
    const result = await window.electron.readAccounts();
    if (result?.error) {
        reportAccountsError(`Failed to load accounts: ${result.error}`);
        return null;
    }

    // a second read gets what this or an overlapping completion wrote
    if (completeFirst && Array.isArray(result) && (await completeSetups(result))) {
        return safeReadAccounts(false);
    }

    if (!Array.isArray(result)) {
        reportAccountsError('Accounts data is in an unexpected format.');
        return null;
    }

    lastAccountsReadError = null;
    // Sort alphabetically by displayName (case-insensitive); fallback to accountId
    try {
        result.sort((a, b) => {
            const nameA = (a?.displayName || a?.accountId || '').toString().trim().toLowerCase();
            const nameB = (b?.displayName || b?.accountId || '').toString().trim().toLowerCase();
            if (nameA < nameB) return -1;
            if (nameA > nameB) return 1;
            return 0;
        });
    } catch (_) {
        // Ignore sort errors
    }
    return result;
}

/**
 * Gets the selected client version from the UI.
 * @returns {string} The selected client version string.
 */
function getSelectedClientVersion() {
    const clientSelect = document.getElementById('client');
    return extractVersion(clientSelect.value);
}

const CANCEL_LOGIN_TEXT = 'Cancel login';
let jagexLoginButton = null;

const HIDE_PROXY_LOGIN_INFO = 'hide_proxy_login_info';
let hideProxyLoginInfo = false;
let proxyLoginInfoShown = false;
let proxyLoginInfoOpen = null;

function showProxyLoginInfo() {
    const modal = document.getElementById('proxy-login-info-modal');
    const okButton = document.getElementById('proxy-login-info-ok');
    if (!modal || !okButton) return Promise.resolve();
    modal.classList.remove('auth-hidden');
    okButton.focus();
    return new Promise((resolve) => {
        okButton.addEventListener(
            'click',
            async () => {
                modal.classList.add('auth-hidden');
                if (document.getElementById('proxy-login-info-hide')?.checked) {
                    hideProxyLoginInfo = true;
                    const properties = await window.electron.readProperties();
                    properties[HIDE_PROXY_LOGIN_INFO] = true;
                    await window.electron.writeProperties(properties);
                }
                resolve();
            },
            { once: true }
        );
    });
}

function maybeShowProxyLoginInfo() {
    if (proxyLoginInfoOpen) return proxyLoginInfoOpen;
    if (proxyLoginInfoShown || hideProxyLoginInfo || getProxyValues().proxyIp.trim() === '') {
        return null;
    }
    proxyLoginInfoShown = true;
    proxyLoginInfoOpen = showProxyLoginInfo().finally(() => {
        proxyLoginInfoOpen = null;
    });
    return proxyLoginInfoOpen;
}

async function runJagexLogin(button) {
    if (jagexLoginButton) {
        if (jagexLoginButton === button) {
            button.classList.add('disabled');
            await window.electron.cancelAuthFlow();
        }
        return;
    }
    const proxyLoginInfo = maybeShowProxyLoginInfo();
    if (proxyLoginInfo) {
        await proxyLoginInfo;
        if (jagexLoginButton) return;
    }
    jagexLoginButton = button;
    const originalText = button.textContent;
    button.textContent = CANCEL_LOGIN_TEXT;
    button.title = 'Finish logging in to Jagex in your browser, or click to cancel.';
    try {
        const authResult = await window.electron.startAuthFlow(getProxyValues());
        window.refreshRuneliteCharacters?.();
        if (authResult?.error) {
            window.electron.errorAlert(authResult.error);
        }
    } catch (err) {
        window.electron.errorAlert(err?.message || String(err));
    } finally {
        jagexLoginButton = null;
        if (button.textContent === CANCEL_LOGIN_TEXT) {
            button.textContent = originalText;
        }
        button.removeAttribute('title');
        button.classList.remove('disabled');
    }
}

/**
 * Handles the play button click event of Jagex account
 */
async function playButtonClickHandler() {
    const playBtn = document.getElementById('play');
    if (jagexLoginButton === playBtn) {
        await runJagexLogin(playBtn);
        return;
    }
    await checkForOutdatedLaunch();

    if (
        playBtn?.innerText.toLowerCase() ===
        'Play With Jagex Account'.toLowerCase()
    ) {
        await openClient();
    } else if (playBtn) {
        await runJagexLogin(playBtn);
    }
}

/**
 * Helper function to update character select and trigger profile update
 * @param {string} accountId - The account ID to select
 * @param {{suppressRender?: boolean}} [options] - Optional flags
 * @returns {void}
 */
function updateCharacterSelection(accountId, options = {}) {
    const characterSelect = document.getElementById('character');
    if (characterSelect) {
        characterSelect.value = accountId;
        // Manually dispatch a change event to trigger the onChange handler
        const changeEvent = new Event('change');
        characterSelect.dispatchEvent(changeEvent);
    }

    if (!options?.suppressRender) {
        renderAccountsList();
    }
}

async function handleJagexAccountLogic(properties) {
    setInterval(async () => {
        const hasChanged = await window.electron.checkFileChange();
        if (hasChanged) {
            window.refreshRuneliteCharacters?.();
            const oldNumberOfAccounts = accounts.length;
            const latestAccounts = await safeReadAccounts();
            if (!latestAccounts) {
                return;
            }
            accounts = latestAccounts;
            await resolvePreferredAccount();
            const newNumberOfAccounts = accounts.length;

            const selectedProfile = document.getElementById('profile')?.value;
            const selectedCharacter =
                document.getElementById('character')?.value;

            // If accounts were deleted externally, ensure UI is updated properly
            if (oldNumberOfAccounts > 0 && newNumberOfAccounts === 0) {
                window.electron.logError(
                    'All accounts were removed externally'
                );
                // Force UI update for removed accounts
                document.getElementById('play').innerHTML =
                    'Login Jagex Account';
            }

            await setupSidebarLayout(accounts.length);

            const orderedClientJars = await orderClientJarsByVersion();
            populateSelectElement('client', orderedClientJars);
            populateProfileSelector(
                await window.electron.listProfiles(),
                selectedProfile
            );
            await setVersionPreference(properties);

            if (newNumberOfAccounts === 0) {
                /**
                 * All accounts were removed
                 * Profile will be updated by setupSidebarLayout
                 * which calls populateAccountSelector with empty accounts
                 */
                await updateProfileBasedOnCharacter();
            } else if (oldNumberOfAccounts !== newNumberOfAccounts) {
                const latestAccount = accounts[0];
                if (latestAccount) {
                    updateCharacterSelection(latestAccount.accountId);
                }
            } else {
                // Check if the selectedCharacter still exists in the accounts array
                const characterExists = accounts.some(
                    (acc) => acc.accountId === selectedCharacter
                );
                if (characterExists) {
                    updateCharacterSelection(selectedCharacter);
                } else if (accounts.length > 0) {
                    // If character no longer exists but there are accounts, select the first one
                    window.electron.logError(
                        'Selected character no longer exists, selecting first available'
                    );
                    updateCharacterSelection(accounts[0].accountId);
                }
            }
            // Attempt to restore persisted selection after any file change
            await restoreSelectedAccountIfAny();
        }
    }, 1000);
}

// The stack goes to the launcher log; the user gets a plain message and a way to that log.
function showErrorToast(message, { logs = true } = {}) {
    const toast = document.getElementById('toast');
    if (!toast) return;
    document.getElementById('toast-logs').hidden = !logs;
    toast.hidden = false;
    // Set the text after unhiding so role="alert" announces it.
    document.getElementById('toast-text').textContent = message;
}

document.getElementById('toast-close')?.addEventListener('click', () => {
    document.getElementById('toast').hidden = true;
});
document.getElementById('toast-logs')?.addEventListener('click', () => {
    window.electron.openLocation('launcher-logs');
});

const UNEXPECTED_ERROR = 'Something went wrong. The details are in the launcher logs.';

// One handler: window.onerror fired for the same errors and logged each one twice.
window.addEventListener('error', (e) => {
    showErrorToast(UNEXPECTED_ERROR);
    window.electron.logError(e.error?.stack || e.message);
});

window.addEventListener('unhandledrejection', (e) => {
    e.preventDefault();
    showErrorToast(UNEXPECTED_ERROR);
    window.electron.logError(e.reason?.stack || String(e.reason));
});

async function initializeLauncher() {
    const properties = await window.electron.readProperties();

    const clientVersion = rememberLatestClientVersion(
        await window.electron.fetchClientVersion()
    );

    const microbotLauncherVersion = await window.electron.launcherVersion();

    document.getElementById('titlebar-version').textContent =
        'v' + microbotLauncherVersion;

    if (properties['client'] === '0.0.0' && clientVersion) {
        document.getElementById('loader-container').style.display = 'block';
        const result = await window.electron.downloadClient(clientVersion);
        if (result?.error) {
            window.electron.errorAlert(result.error);
            properties['client'] = '0.0.0';
        } else {
            properties['client'] = clientVersion;
        }
    }

    // Nightly has its own download messages, and the periodic check skips it.
    if (properties['client'] === '0.0.0' && !clientVersion && properties[CLIENT_CHANNEL] !== 'nightly') {
        showErrorToast(
            'Could not reach microbot.cloud to download the Microbot client. Check your internet connection. The launcher tries again every 5 minutes and shows Update Now when the download is ready, or restart the launcher to try now.',
            { logs: false }
        );
    }

    document.getElementById('loader-container').style.display = 'none';

    await window.electron.writeProperties(properties);

    const result = await window.electron.cleanUnusedClients(clientVersion);
    if (result?.error) {
        window.electron.logError(result.error);
    }

    wireAccountChange();

    //Init buttons and UI
    await initUI(properties);

    await checkForClientUpdate(properties);

    startUpdateChecks();

    await handleJagexAccountLogic(properties);

    document.querySelectorAll('.loadingButton').forEach((button) => {
        button.addEventListener('click', startLoading);
    });

    loadLandingPageWebview();

    await window.maybeShowSetupGuide?.();
}

/*
 * Whenever the character select changes, we show the account's pinned profile, else the last
 * profile it used, else the default
 */
function wireAccountChange() {
    // A profile choice is saved on the selected Jagex account in accounts.json
    document
        .getElementById('profile')
        .addEventListener('change', async (event) => {
            const account = selectedJagexAccount();
            if (account) {
                const profile = event.target.value;
                const result = await window.electron.setProfileJagexAccount(account.accountId, profile);
                if (result?.error) {
                    window.electron.logError(`Could not save profile: ${result.error}`);
                    window.electron.errorAlert(`Couldn't save the Profile for ${shownName(account, 'this account')}. Try again.`);
                    if (selectedJagexAccount()?.accountId === account.accountId) event.target.value = effectiveProfile(currentEntry(account));
                } else {
                    currentEntry(account).profile = profile;
                }
            }
            labelProfileOptions(await window.electron.readProperties());
        });

    document
        .getElementById('character')
        .addEventListener('change', async (event) => {
            const selectedAccount = event.target.value;
            const latestAccounts = await safeReadAccounts();
            if (latestAccounts) {
                accounts = latestAccounts;
            }
            // another account was picked meanwhile; its own change event shows it
            if (document.getElementById('character')?.value !== selectedAccount) return;
            const accountsData = latestAccounts ?? accounts;

            if (selectedAccount && selectedAccount !== 'none') {
                const account = accountsData.find(
                    (x) => x.accountId === selectedAccount
                );
                if (account) {
                    document.getElementById('profile').value = effectiveProfile(account);
                    await syncLaunchSettings(account);
                }
            } else {
                await syncLaunchSettings(null);
            }
            // another account was picked while this one was shown; that pick saves and shows itself
            if (document.getElementById('character')?.value !== selectedAccount) return;
            refreshAccountDashboardSwitch();
            await syncHwidSpoofSwitch();
            if (!restoringSelectedAccount) {
                await persistSelectedAccount(selectedAccount);
            }
        });
}

// every account owns its profile (completeSetups fills it in)
function effectiveProfile(account) {
    return (typeof account?.profile === 'string' && account.profile.trim()) || 'default';
}

function selectedJagexAccount() {
    const selected = document.getElementById('character')?.value;
    return accounts?.find((x) => x.accountId === selected) || null;
}

// the account's own clientRam or launchProxy, or '' when it has none yet
function ownLaunchSetting(account, key) {
    return typeof account?.[key] === 'string' ? account[key].trim() : '';
}

// same rules as completeAccountSetups in libs/accounts-loader.js
function needsSetup(account) {
    const launch = ownLaunchSetting(account, 'launchProxy');
    return !ownLaunchSetting(account, 'profile') || !/^\d+(\.\d+)?[mg]$/i.test(ownLaunchSetting(account, 'clientRam')) ||
        typeof account?.hwidSpoof !== 'boolean' || !(launch === DIRECT_PROXY || launch === MISSING_PROXY || parseProxyEndpoint(launch)) ||
        account?.launchProxyLegacy === true;
}

// the first read of this run migrates saved accounts from the saved values; later, new accounts copy the account used last
let setupsCompletedOnce = false;

// An account without its own setup (saved before this, or just added) starts from the account used last, else the
// saved values, with the default profile; the proxy it logged in through wins, as selecting it always did.
async function completeSetups(list) {
    const firstRead = !setupsCompletedOnce;
    if (!window.electron.completeAccountSetups || !list.some(needsSetup)) {
        setupsCompletedOnce = true;
        return false;
    }
    const last = firstRead ? null : selectedJagexAccount();
    const properties = await withProperties(async (props) => {
        // login proxies join the saved list so the proxy menu can show them
        const proxies = readSavedProxies(props);
        let added = false;
        for (const account of list) {
            // the proxy it logged in through, or an address an earlier build saved on it
            const login = account?.launchProxyLegacy === true
                ? ownLaunchSetting(account, 'launchProxy')
                : needsSetup(account) && !ownLaunchSetting(account, 'launchProxy') ? ownLaunchSetting(account, 'proxyIp') : '';
            if (!login || !parseProxyEndpoint(login) || proxies.some((proxy) => proxy.address === login) || currentRentalAddress(proxies, login) || rotatedPlanAddress(proxies, login)) continue;
            proxies.push({ name: '', address: login });
            added = true;
        }
        if (added) {
            props[PROXIES_KEY] = proxies;
            await window.electron.writeProperties(props);
        }
        return props;
    });
    const result = await window.electron.completeAccountSetups({
        profile: typeof properties[DEFAULT_PROFILE_KEY] === 'string' ? properties[DEFAULT_PROFILE_KEY] : 'default',
        clientRam: ownLaunchSetting(last, 'clientRam') || properties['client_ram'],
        hwidSpoof: typeof last?.hwidSpoof === 'boolean' ? last.hwidSpoof : properties['hwid_spoof'] === 'true',
        launchProxy: ownLaunchSetting(last, 'launchProxy') ||
            (typeof properties['proxyip'] === 'string' && properties['proxyip'].trim()) || DIRECT_PROXY
    });
    if (result?.error) {
        window.electron.logError(`Could not give every account its own setup: ${result.error}`);
        return false;
    }
    setupsCompletedOnce = true;
    // true even when an overlapping read did the writing, so this caller reads the completed file too
    return true;
}

// an account's name for a message
function shownName(account, plain) {
    return account?.displayName?.trim() || plain;
}

// "A, B" (or "3 accounts") for a message
function accountNames(users) {
    return users.length > 2 ? `${users.length} accounts` : users.map((account) => shownName(account, 'an account')).join(', ');
}

// " · also used by A, B" for a menu row, leaving out the selected account so the closed menu stays short;
// more than two gives a count
function usedByText(users) {
    const selected = document.getElementById('character')?.value;
    const others = users.filter((account) => account.accountId !== selected);
    if (others.length === 0) return '';
    if (others.length > 2) return ` · also used by ${others.length} account${others.length === 1 ? '' : 's'}`;
    return ` · also used by ${others.map((account) => shownName(account, 'an account')).join(', ')}`;
}

function profileUsers(profile) {
    return (accounts || []).filter((account) => effectiveProfile(account) === profile);
}

// the saved proxy an account's launchProxy points at now ('' for direct or a proxy no longer saved)
function resolvedLaunchProxy(launch, proxies) {
    if (!launch || launch === DIRECT_PROXY) return '';
    if (proxies.some((proxy) => proxy.address === launch)) return launch;
    return currentRentalAddress(proxies, launch) ?? rotatedPlanAddress(proxies, launch) ?? launch;
}

function proxyUsers(address) {
    return (accounts || []).filter((account) => {
        const launch = ownLaunchSetting(account, 'launchProxy');
        return address ? resolvedLaunchProxy(launch, knownProxies) === address : launch === DIRECT_PROXY;
    });
}

// the profile menu says which profile new accounts start with and who uses each
let defaultProfileName = '';

function labelProfileOptions(properties) {
    if (properties) defaultProfileName = typeof properties[DEFAULT_PROFILE_KEY] === 'string' ? properties[DEFAULT_PROFILE_KEY] : '';
    const select = document.getElementById('profile');
    if (!select?.options) return;
    const fallback = defaultProfileName;
    for (const option of Array.from(select.options)) {
        const name = option.value === 'default' ? 'Default' : option.value;
        // the chosen entry keeps its plain name: the closed menu looks as before
        option.textContent = option.value === select.value
            ? name
            : `${name}${option.value === fallback ? ' · new accounts start here' : ''}${usedByText(profileUsers(option.value))}`;
    }
    repaintSelect(select);
}

// Chromium keeps drawing a closed menu's old label when the chosen option's text changes
function repaintSelect(select) {
    const index = select.selectedIndex;
    select.selectedIndex = -1;
    select.selectedIndex = index;
}

// one grey line under an account's name: "Profile Alpha · 10 GB · Spoof on · No proxy"
function accountSetupLine(account) {
    const profile = effectiveProfile(account);
    const launch = ownLaunchSetting(account, 'launchProxy');
    const saved = knownProxies.find((proxy) => proxy.address === resolvedLaunchProxy(launch, knownProxies));
    const proxy = !launch || launch === DIRECT_PROXY
        ? 'No proxy'
        : launch === MISSING_PROXY ? 'Proxy removed' : saved?.name || proxyLocation(saved || { address: launch });
    return [
        profile === 'default' ? 'Default' : profile,
        formatRamLabel(sanitizeRamPreference(account?.clientRam)),
        account?.hwidSpoof ? 'Spoof on' : 'Spoof off',
        proxy
    ].join(' · ');
}

// shows the account's own profile, RAM and proxy (the spoof switch syncs itself); with none, the saved values
async function syncLaunchSettings(account) {
    const properties = await window.electron.readProperties();
    // another account was picked meanwhile; its own change event shows its settings
    const selected = document.getElementById('character')?.value;
    if (account ? account.accountId !== selected : accounts?.some((x) => x.accountId === selected)) return;
    const ramSelect = document.getElementById('client-ram');
    if (ramSelect) {
        ensureRamOption(ramSelect, sanitizeRamPreference(ownLaunchSetting(account, 'clientRam') || properties['client_ram']));
    }
    if (!account) {
        const profileSelect = document.getElementById('profile');
        if (profileSelect) profileSelect.value = properties[DEFAULT_PROFILE_KEY] || 'default';
    }
    labelProfileOptions(properties);
    // renderProxySelect shows the selected account's own proxy over the saved one
    renderProxySelect(readSavedProxies(properties), typeof properties['proxyip'] === 'string' ? properties['proxyip'].trim() : '');
    showSavedNote(account);
}

function showSavedNote(account) {
    const note = document.getElementById('account-setup-note');
    if (note) note.textContent = account ? `These settings apply to ${shownName(account, 'this account')} only` : '';
}

const SETTING_NAMES = { clientRam: 'Client RAM', launchProxy: 'Proxy' };

async function saveLaunchSetting(account, key, value) {
    const result = await window.electron.setLaunchSettingJagexAccount(account.accountId, key, value);
    if (result?.error) {
        // the raw error goes to the log; the player gets the setting's name
        window.electron.logError(`Could not save ${key}: ${result.error}`);
        window.electron.errorAlert(`Couldn't save the ${SETTING_NAMES[key] || 'setting'} for ${shownName(account, 'this account')}. Try again.`);
        return false;
    }
    const entry = currentEntry(account);
    if (value === null) delete entry[key];
    else entry[key] = value;
    return true;
}

// the account's entry in the accounts list as it is now: a read since the save started replaces the objects
function currentEntry(account) {
    return accounts?.find((x) => x.accountId === account.accountId) || account;
}

// Play starts the account's own saved setup rather than what the menus show, which can lag a switch by a moment.
// The menus are only the fallback for an account whose setup is not filled in yet.
function launchSetupFor(account) {
    const launch = ownLaunchSetting(account, 'launchProxy');
    const address = resolvedLaunchProxy(launch, knownProxies);
    const proxy = launch
        ? { proxyIp: knownProxies.some((saved) => saved.address === address) ? address : '' }
        : getProxyValues();
    const ram = ownLaunchSetting(account, 'clientRam');
    return {
        proxy,
        ramPreference: ram ? sanitizeRamPreference(ram) : getClientRamPreference(),
        hwidSpoof: typeof account.hwidSpoof === 'boolean' ? account.hwidSpoof : getHwidSpoofPreference(),
        launchAccount: { ...account, profile: effectiveProfile(account) }
    };
}

// a proxy kept on the account that left the proxy list shows as No proxy, so ask instead of starting direct unnoticed
async function confirmMissingLaunchProxy(account, proxyIp) {
    const launch = ownLaunchSetting(account, 'launchProxy');
    if (!launch || launch === DIRECT_PROXY || proxyIp) return true;
    const name = account.displayName?.trim() || 'this account';
    const confirmed = await window.electron.showConfirmationDialog(
        `The proxy saved for ${name} is gone`,
        `${name} keeps its own proxy, but that proxy is no longer in your proxy list or Microbot plan. Cancel to pick a proxy for ${name}, or start without a proxy. The web dashboard will not start ${name} until you pick a proxy for it.`,
        'Proxy check',
        'Cancel',
        'Start without a proxy',
        { defaultId: 0, cancelId: 0, confirmIndex: 1 }
    );
    return confirmed === true;
}

// call only after accounts were read successfully: a star on an account that is gone is cleared
function resolvePreferredAccount() {
    return withProperties(async (props) => {
        const pinned = props[PREFERRED_ACCOUNT];
        if (pinned && accounts.some((a) => a.accountId === pinned)) {
            preferredAccountId = pinned;
            return pinned;
        }
        preferredAccountId = null;
        if (pinned !== undefined) {
            delete props[PREFERRED_ACCOUNT];
            await window.electron.writeProperties(props);
        }
        return null;
    });
}

function togglePreferredAccount(accountId) {
    return withProperties(async (props) => {
        if (props[PREFERRED_ACCOUNT] === accountId) {
            delete props[PREFERRED_ACCOUNT];
            preferredAccountId = null;
        } else {
            props[PREFERRED_ACCOUNT] = accountId;
            preferredAccountId = accountId;
        }
        await window.electron.writeProperties(props);
    });
}

// a starred account is chosen before the first change event, so no other account's proxy or profile is applied on the way
async function selectStartupAccount(accountsData) {
    const pinned = accountsData ? await resolvePreferredAccount() : null;
    await setupSidebarLayout(accounts.length, pinned);
    if (!pinned) await restoreSelectedAccountIfAny();
}

window.addEventListener('load', async () => {
    setupAuthUI();
    window.electron.ipcRenderer.receive('auth:changed', () => refreshAuthStatus());
    await refreshAuthStatus();
    setTimeout(offerRemoteStart, 4000);
});

function populateSelectElement(selectId, options) {
    const selectElement = document.getElementById(selectId);

    // Clear any existing options
    selectElement.innerHTML = '';

    // Add each option from the array to the select element
    options.forEach((optionText) => addSelectElement(selectId, optionText));
}

function addSelectElement(selectId, option) {
    // Get the select element by its ID
    const selectElement = document.getElementById(selectId);

    // Create a new option element
    const newOption = document.createElement('option');

    // Set the value and text of the new option
    if (option && typeof option === 'object') {
        newOption.value = option.file;
        newOption.text = option.label || option.file;
        newOption.title = option.file;
    } else {
        newOption.value = option;
        newOption.text = option;
    }

    // Add the new option to the select element
    selectElement.appendChild(newOption);
}

function populateProfileSelector(profiles = [], selectedProfile = null) {
    // Get the select element by its ID
    const profileSelect = document.getElementById('profile');

    // Clear any existing options (optional)
    profileSelect.innerHTML = '';

    // Create a default "default" option
    const defaultOption = document.createElement('option');
    defaultOption.value = 'default';
    defaultOption.textContent = 'Default';
    profileSelect.appendChild(defaultOption);

    // Only try to populate if profiles are available and not empty
    if (Array.isArray(profiles) && profiles.length > 0) {
        profiles.forEach((profile) => {
            addSelectElement('profile', profile);
        });
    }

    if (selectedProfile) {
        profileSelect.value = selectedProfile;
    }
    labelProfileOptions();
}

function populateAccountSelector(characters = [], selectedAccount = null) {
    // Get the select element by its ID
    const characterSelect = document.getElementById('character');

    // Clear any existing options (optional)
    characterSelect.innerHTML = '';

    // Placeholder only while no Jagex account is added; clients can't start without one.
    if (characters.length === 0) {
        const defaultOption = document.createElement('option');
        defaultOption.value = 'none';
        defaultOption.textContent = 'None';
        characterSelect.appendChild(defaultOption);
    }

    // Iterate over the characters array and create option elements
    characters.forEach((character) => {
        const option = document.createElement('option');
        option.value = character.accountId; // Set sessionId as the value
        option.textContent = character.displayName; // Set displayName as the text
        characterSelect.appendChild(option); // Add the option to the select element
    });

    if (selectedAccount) {
        updateCharacterSelection(selectedAccount, { suppressRender: true });
    }
}

function renderAccountsList() {
    const listContainer = document.getElementById(
        'accounts-dropdown-container'
    );
    if (!listContainer) {
        return;
    }

    listContainer.innerHTML = '';

    if (typeof cleanupAccountsDropdownListeners === 'function') {
        cleanupAccountsDropdownListeners();
        cleanupAccountsDropdownListeners = null;
    }

    if (!Array.isArray(accounts) || accounts.length === 0) {
        listContainer.style.display = 'none';
        return;
    }

    listContainer.style.display = 'block';

    const dropdown = document.createElement('div');
    dropdown.className = 'accounts-dropdown';

    const toggleButton = document.createElement('button');
    toggleButton.type = 'button';
    toggleButton.className = 'accounts-dropdown-toggle';
    toggleButton.setAttribute('aria-haspopup', 'listbox');
    toggleButton.setAttribute('aria-expanded', 'false');

    const toggleLabel = document.createElement('span');
    toggleLabel.className = 'accounts-dropdown-label';

    const countBadge = document.createElement('span');
    countBadge.className = 'accounts-dropdown-count';
    countBadge.textContent = String(accounts.length);

    const toggleIcon = document.createElement('span');
    toggleIcon.className = 'accounts-dropdown-icon';
    toggleIcon.setAttribute('aria-hidden', 'true');
    toggleIcon.textContent = '▾';

    const characterSelect = document.getElementById('character');
    const initialSelectedValue = characterSelect?.value || 'none';
    let currentSelectedValue = initialSelectedValue;

    const getAccountLabel = (account) => {
        const label = account?.displayName?.trim();
        return label && label.length > 0 ? label : 'Not set';
    };

    const updateToggleLabel = (value) => {
        if (value === 'none') {
            toggleLabel.textContent = 'None';
            toggleButton.setAttribute('aria-label', 'No Jagex account selected. Pick one to play.');
            toggleButton.title = 'No Jagex account selected. Pick one to play.';
            return;
        }

        const matchingAccount = accounts.find(
            (account) => account.accountId === value
        );

        if (matchingAccount) {
            const label = getAccountLabel(matchingAccount);
            toggleLabel.textContent = label;
            toggleButton.setAttribute('aria-label', `Selected ${label}`);
            toggleButton.title = `Selected ${label}`;
        } else {
            toggleLabel.textContent = 'Select Jagex account';
            toggleButton.setAttribute('aria-label', 'Select a Jagex account');
            toggleButton.title = 'Select a Jagex account';
        }
    };

    updateToggleLabel(currentSelectedValue);

    toggleButton.append(toggleLabel, countBadge, toggleIcon);

    const panel = document.createElement('div');
    panel.className = 'accounts-dropdown-panel';
    panel.setAttribute('role', 'listbox');

    const searchWrapper = document.createElement('div');
    searchWrapper.className = 'accounts-search-wrapper';

    const searchInput = document.createElement('input');
    searchInput.type = 'text';
    searchInput.className = 'accounts-search-input';
    searchInput.placeholder = 'Search accounts…';
    searchInput.setAttribute('aria-label', 'Search saved accounts');

    searchWrapper.appendChild(searchInput);

    const optionsList = document.createElement('div');
    optionsList.className = 'accounts-options';

    const emptyMessage = document.createElement('div');
    emptyMessage.className = 'accounts-options-empty';
    emptyMessage.textContent = 'No accounts match your search.';

    const closeDropdown = () => {
        dropdown.classList.remove('open');
        toggleButton.setAttribute('aria-expanded', 'false');
        searchInput.value = '';
    };

    const setSelectedAccount = (value) => {
        currentSelectedValue = value;
        updateToggleLabel(value);
        updateCharacterSelection(value, { suppressRender: true });
        closeDropdown();
        toggleButton.focus();
    };

    const createAccountOption = (account) => {
        const optionRow = document.createElement('div');
        optionRow.className = 'account-option';
        optionRow.setAttribute('role', 'option');
        optionRow.dataset.accountId = account.accountId;

        if (account.accountId === currentSelectedValue) {
            optionRow.classList.add('selected');
            optionRow.setAttribute('aria-selected', 'true');
        } else {
            optionRow.setAttribute('aria-selected', 'false');
        }

        const label = getAccountLabel(account);

        const setup = accountSetupLine(account);

        const nameButton = document.createElement('button');
        nameButton.type = 'button';
        nameButton.className = 'account-option-name';
        nameButton.textContent = label;
        nameButton.title = `Select ${label}: ${setup}`;
        // the name and setup are two lines on screen but one run of text to a screen reader
        nameButton.setAttribute('aria-label', `Select ${label}, ${setup}`);
        const meta = document.createElement('span');
        meta.className = 'account-option-meta';
        meta.textContent = setup;
        nameButton.append(meta);
        nameButton.addEventListener('click', () => {
            setSelectedAccount(account.accountId);
        });

        const starred = account.accountId === preferredAccountId;
        const starButton = document.createElement('button');
        starButton.type = 'button';
        starButton.className = 'account-option-star';
        starButton.setAttribute('aria-pressed', starred ? 'true' : 'false');
        starButton.title = starred
            ? `Stop opening the launcher on ${label}`
            : `Open the launcher on ${label} every time`;
        starButton.setAttribute('aria-label', starButton.title);
        starButton.innerHTML = `<svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="${starred ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9L12 3z"/></svg>`;
        starButton.addEventListener('click', async (event) => {
            event.stopPropagation();
            await togglePreferredAccount(account.accountId);
            renderAccountsList();
        });

        const deleteButton = document.createElement('button');
        deleteButton.type = 'button';
        deleteButton.className = 'account-option-delete';
        deleteButton.dataset.accountId = account.accountId;
        deleteButton.title = `Delete ${label}`;
        deleteButton.setAttribute('aria-label', `Delete ${label}`);
        deleteButton.innerHTML =
            '<svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14"><path d="M6 6L18 18M18 6L6 18" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" fill="none"/></svg>';
        deleteButton.addEventListener('click', async (event) => {
            event.stopPropagation();
            closeDropdown();
            await handleAccountDelete(account.accountId);
        });

        optionRow.append(nameButton, starButton, deleteButton);
        return optionRow;
    };

    const renderOptions = (filterText = '') => {
        optionsList.innerHTML = '';
        const normalizedFilter = filterText.trim().toLowerCase();
        let visibleCount = 0;

        accounts.forEach((account) => {
            const displayName = getAccountLabel(account).toLowerCase();
            if (
                normalizedFilter &&
                !displayName.includes(normalizedFilter)
            ) {
                return;
            }

            optionsList.appendChild(createAccountOption(account));
            visibleCount += 1;
        });

        if (visibleCount === 0) {
            optionsList.appendChild(emptyMessage.cloneNode(true));
        }
    };

    const fitDropdownToBoundary = () => {
        const boundary = (dropdown.closest('.sidebar') || document.body).getBoundingClientRect();
        const rect = dropdown.getBoundingClientRect();
        const edgeGap = 12;
        const spaceBelow = boundary.bottom - rect.bottom - edgeGap;
        const spaceAbove = rect.top - boundary.top - edgeGap;
        const openUp = spaceBelow < 200 && spaceAbove > spaceBelow;
        const room = openUp ? spaceAbove : spaceBelow;
        dropdown.classList.toggle('open-up', openUp);
        optionsList.style.maxHeight = `${Math.max(120, Math.min(240, room - searchWrapper.offsetHeight - 12))}px`;
    };

    const openDropdown = () => {
        dropdown.classList.add('open');
        toggleButton.setAttribute('aria-expanded', 'true');
        renderOptions(searchInput.value);
        fitDropdownToBoundary();
        requestAnimationFrame(() => {
            searchInput.focus();
        });
    };

    toggleButton.addEventListener('click', () => {
        if (dropdown.classList.contains('open')) {
            closeDropdown();
        } else {
            openDropdown();
        }
    });

    searchInput.addEventListener('input', (event) => {
        renderOptions(event.target.value);
    });

    const handleOutsideClick = (event) => {
        if (!dropdown.contains(event.target)) {
            closeDropdown();
        }
    };

    const handleEscapeKey = (event) => {
        if (event.key === 'Escape') {
            if (dropdown.classList.contains('open')) {
                closeDropdown();
                toggleButton.focus();
            }
        }
    };

    document.addEventListener('click', handleOutsideClick);
    document.addEventListener('keydown', handleEscapeKey);

    cleanupAccountsDropdownListeners = () => {
        document.removeEventListener('click', handleOutsideClick);
        document.removeEventListener('keydown', handleEscapeKey);
    };

    panel.append(searchWrapper, optionsList);
    dropdown.append(toggleButton, panel);
    listContainer.appendChild(dropdown);
}

async function handleAccountDelete(accountId) {
    if (!accountId) {
        return;
    }

    const account = accounts.find((acc) => acc.accountId === accountId);
    if (!account) {
        window.electron.errorAlert('Account not found.');
        return;
    }

    const confirmation = await window.electron.showConfirmationDialog(
        'Delete account?',
        'This will permanently remove this account. This action cannot be undone.',
        'Delete account?',
        'Cancel',
        'Delete',
        {
            defaultId: 0,
            cancelId: 0,
            confirmIndex: 1
        }
    );

    if (typeof confirmation !== 'boolean') {
        if (confirmation?.error) {
            window.electron.errorAlert(
                `Failed to confirm deletion: ${confirmation.error}`
            );
        }
        return;
    }

    if (!confirmation) {
        return;
    }

    const result = await window.electron.deleteAccount(accountId);
    window.refreshRuneliteCharacters?.();
    if (result?.error) {
        window.electron.errorAlert(
            `Failed to delete account: ${result.error}`
        );
        return;
    }

    const updatedAccounts = await safeReadAccounts();
    if (!updatedAccounts) {
        return;
    }

    accounts = updatedAccounts;
    await resolvePreferredAccount();
    await setupSidebarLayout(accounts.length);
    await updateProfileBasedOnCharacter();
}

async function removeAccountsHandler() {
    const count = accounts.length;
    const userConfirmed = confirm(
        `Remove ${count === 1 ? 'your Jagex character' : `all ${count} Jagex characters`} from this launcher? ` +
            'Your game accounts are not affected, and you can add them again by logging in.'
    );
    if (!userConfirmed) return;

    // Remove accounts via the Electron API
    await window.electron.removeAccounts();
    window.refreshRuneliteCharacters?.();

    // Update the global accounts array
    accounts = [];
    await resolvePreferredAccount();

    // Reset UI to show no accounts state
    await setupSidebarLayout(0);

    // Update the profile to default
    await updateProfileBasedOnCharacter();

    // Update the play button text
    document.getElementById('play').innerHTML = 'Login Jagex Account';
}

function setupLogoutButton() {
    const logoutBtn = document.getElementById('logout');
    logoutBtn?.removeEventListener('click', removeAccountsHandler);
    logoutBtn?.addEventListener('click', removeAccountsHandler);
}

async function setupSidebarLayout(amountOfAccounts, startupAccount = null) {
    const selectedAccount = startupAccount || document.getElementById('character')?.value;
    const playJagexButton = document.getElementById('play');
    const logoutButton = document.getElementById('logout');
    const addAccountsButton = document.getElementById('add-accounts');
    const oldLoginHelp = document.getElementById('old-login-help');
    const characterSelectLabel = document.querySelector(
        'label[for="character"]'
    );
    const accountsDropdownContainer = document.getElementById(
        'accounts-dropdown-container'
    );

    if (amountOfAccounts > 0) {
        playJagexButton.innerHTML = 'Play With Jagex Account';
        logoutButton.style.display = 'block';
        if (characterSelectLabel) {
            characterSelectLabel.style.display = 'block';
        }
        if (accountsDropdownContainer) {
            accountsDropdownContainer.style.display = 'block';
        }
        addAccountsButton.style.display = 'block';
        if (oldLoginHelp) oldLoginHelp.style.display = 'none';
        populateAccountSelector(accounts, selectedAccount);
        const accountStillExists = accounts.some(
            (acc) => acc.accountId === selectedAccount
        );
        if (!accountStillExists) {
            if (accounts.length > 0) {
                updateCharacterSelection(accounts[0].accountId, {
                    suppressRender: true
                });
            } else {
                updateCharacterSelection('none', { suppressRender: true });
            }
        }
        // Note: populateAccountSelector uses updateCharacterSelection which
        // triggers the profile update via the change event
        setupLogoutButton();
        setupAddAccountsButton();
    } else {
        // Reset UI for no accounts state
        playJagexButton.innerHTML = 'Login Jagex Account';
        logoutButton.style.display = 'none';
        if (characterSelectLabel) {
            characterSelectLabel.style.display = 'none';
        }
        if (accountsDropdownContainer) {
            accountsDropdownContainer.style.display = 'none';
        }
        addAccountsButton.style.display = 'none';
        // With no accounts added, point people still on a pre-Jagex login to the upgrade steps.
        if (oldLoginHelp) oldLoginHelp.style.display = 'block';

        // Clear character selector and make sure 'none' is selected
        populateAccountSelector([], 'none');

        // Also reset the profile to default
        updateProfileBasedOnCharacter();
    }

    renderAccountsList();
}

async function addAccountsHandler() {
    await runJagexLogin(document.getElementById('add-accounts'));
}

function setupAddAccountsButton() {
    const addAccountsButton = document.getElementById('add-accounts');
    addAccountsButton?.removeEventListener('click', addAccountsHandler);
    addAccountsButton?.addEventListener('click', addAccountsHandler);
}

function setupRefreshAccountsButton() {
    const refreshBtn = document.getElementById('refresh-accounts');
    if (!refreshBtn) return;
    refreshBtn.addEventListener('click', async () => {
        refreshBtn.disabled = true;
        try {
            const result = await window.electron.refreshAccounts(getProxyValues());
            window.refreshRuneliteCharacters?.();
            if (result?.error) {
                window.electron.errorAlert(result.error);
                return;
            }
            const updated = result?.accounts;
            if (Array.isArray(updated)) {
                // Sort updated accounts alphabetically
                accounts = [...updated].sort((a, b) => {
                    const nameA = (a?.displayName || a?.accountId || '').toString().trim().toLowerCase();
                    const nameB = (b?.displayName || b?.accountId || '').toString().trim().toLowerCase();
                    if (nameA < nameB) return -1;
                    if (nameA > nameB) return 1;
                    return 0;
                });
                await setupSidebarLayout(accounts.length);
                await updateProfileBasedOnCharacter();
                await restoreSelectedAccountIfAny();
            } else {
                // fallback: re-read accounts via existing flow
                const latestAccounts = await safeReadAccounts();
                if (latestAccounts) {
                    accounts = latestAccounts; // already sorted in safeReadAccounts
                    await setupSidebarLayout(accounts.length);
                    await updateProfileBasedOnCharacter();
                    await restoreSelectedAccountIfAny();
                }
            }
            if (result?.warning) {
                window.electron.errorAlert(result.warning);
            }
        } catch (err) {
            window.electron.errorAlert(err?.message || String(err));
        } finally {
            refreshBtn.disabled = false;
        }
    });
}

/**
 * Extracts the version number from a string.
 * e.g., "microbot-1.9.6.1.jar" becomes "1.9.6.1"
 * @param {string} versionString - The string containing the version.
 * @returns {string} The extracted version number.
 */
function extractVersion(versionString) {
    const s = String(versionString ?? '');
    return s.replace(/^microbot-/, '').replace(/\.jar$/, '');
}

async function resolveLaunchVersion() {
    if (channelSwitching) return null;
    if (isNightlyChannel()) {
        const info = await prepareNightlyClient(
            'Check your internet connection, or click Stable under Version to keep playing.'
        );
        return info?.build || null;
    }
    const selectedVersion = document.getElementById('client').value;
    if (!selectedVersion || !selectedVersion.includes('microbot-')) {
        window.electron.errorAlert('Please select a valid client version');
        return null;
    }
    const version = extractVersion(selectedVersion);
    const result = await downloadClientIfNotExist(version);
    return result?.exists ? version : null;
}

async function recordClientUse(version) {
    if (version.startsWith('nightly-')) return;
    const result = await window.electron.updateClientJarTTL(version);
    if (result?.error) {
        window.electron.logError(result.error);
    }
}

function isNightlyChannel() {
    return clientChannel === 'nightly';
}

function formatNightlyBuildTime(iso, now = new Date()) {
    const date = new Date(iso);
    if (!iso || Number.isNaN(date.getTime())) return '';
    const time = date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const days = Math.round((startOfDay(now) - startOfDay(date)) / (24 * 60 * 60 * 1000));
    if (days === 0) return `today at ${time}`;
    if (days === 1) return `yesterday at ${time}`;
    return `${date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}, ${time}`;
}

function renderChannel() {
    document.querySelectorAll('.channel-option').forEach((button) => {
        button.setAttribute('aria-pressed', button.dataset.channel === clientChannel ? 'true' : 'false');
        button.disabled = channelSwitching;
    });
    const playButton = document.getElementById('play');
    if (playButton) playButton.disabled = channelSwitching;
    const clientRow = document.getElementById('client-row');
    if (clientRow) clientRow.hidden = isNightlyChannel();
    const nightlyInfo = document.getElementById('nightly-info');
    if (nightlyInfo) nightlyInfo.hidden = !isNightlyChannel();
}

function renderNightlyInfo(status) {
    const title = document.getElementById('nightly-info-title');
    const hint = document.getElementById('nightly-info-hint');
    if (!title || !hint) return;
    const installed = status?.installed;
    const builtAt = installed ? formatNightlyBuildTime(installed.builtAt) : '';
    title.textContent = builtAt ? `Nightly, built ${builtAt}` : 'Nightly';
    let message;
    let warning = false;
    if (nightlyNotice) {
        message = nightlyNotice;
        warning = true;
    } else if (installed && status?.error) {
        message = `${status.error} Using the build you have.`;
        warning = true;
    } else if (installed && status?.updateAvailable) {
        message = 'A newer build is out. It downloads when you press Play.';
    } else if (installed) {
        message = 'Checks for a newer build when you press Play.';
    } else {
        message = 'Downloads when you press Play.';
    }
    hint.textContent = message;
    hint.classList.toggle('update', !warning && Boolean(installed && status?.updateAvailable));
    hint.classList.toggle('warning', warning);
}

async function refreshNightlyInfo(checkRemote = false) {
    if (!isNightlyChannel()) return;
    try {
        const status = await window.electron.nightlyStatus(checkRemote);
        if (isNightlyChannel()) renderNightlyInfo(status);
    } catch (error) {
        window.electron.logError(`Nightly status failed: ${error?.message || error}`);
    }
}

async function prepareNightlyClient(failureHint) {
    const loader = document.getElementById('loader-container');
    if (loader) loader.style.display = 'block';
    try {
        const result = await window.electron.prepareNightly();
        if (!result || result.error || !result.info?.build) {
            window.electron.errorAlert(
                `${result?.error || 'The nightly download failed.'}\n\n${failureHint}`
            );
            return null;
        }
        nightlyNotice = result.warning || null;
        if (result.warning) {
            window.electron.logError(result.warning);
        }
        window.electron.logError(`Using nightly ${result.info.version} (${result.info.build})`);
        renderNightlyInfo({ installed: result.info });
        return result.info;
    } finally {
        if (loader) loader.style.display = 'none';
    }
}

function setBackgroundInert(inert) {
    document.querySelectorAll('#main-container, #loader-container').forEach((element) => {
        element.inert = inert;
    });
}

function anotherDialogOpen() {
    const loader = document.getElementById('loader-container');
    return Boolean(
        document.querySelector('.auth-modal:not(.auth-hidden)') ||
        document.querySelector('#setup-guide:not(.guide-hidden)') ||
        document.querySelector('#guide-resume:not(.guide-hidden)') ||
        (loader && loader.style.display === 'block')
    );
}

function askRemoteStart() {
    const modal = document.getElementById('remote-start-ask-modal');
    const okButton = document.getElementById('remote-start-ask-ok');
    const cancelButton = document.getElementById('remote-start-ask-cancel');
    if (!modal || !okButton || !cancelButton) return Promise.resolve(false);
    const returnFocus = document.activeElement;
    modal.classList.remove('auth-hidden');
    setBackgroundInert(true);
    modal.querySelector('.auth-card')?.focus();
    return new Promise((resolve) => {
        const close = (confirmed) => {
            modal.classList.add('auth-hidden');
            setBackgroundInert(false);
            okButton.removeEventListener('click', onConfirm);
            cancelButton.removeEventListener('click', onCancel);
            document.removeEventListener('keydown', onKeydown);
            if (returnFocus?.isConnected) returnFocus.focus();
            resolve(confirmed);
        };
        const onConfirm = () => close(true);
        const onCancel = () => close(false);
        const onKeydown = (event) => {
            if (event.key === 'Escape') close(false);
        };
        okButton.addEventListener('click', onConfirm);
        cancelButton.addEventListener('click', onCancel);
        document.addEventListener('keydown', onKeydown);
    });
}

async function offerRemoteStart() {
    const remote = window.electron?.remoteStart;
    if (remoteStartAsking || !remote?.offer || anotherDialogOpen()) return;
    remoteStartAsking = true;
    try {
        const { offer } = (await remote.offer()) || {};
        if (!offer || anotherDialogOpen()) return;
        const confirmed = await askRemoteStart();
        await remote.offerAnswered();
        if (!confirmed) return;
        const result = await remote.setEnabled(true);
        if (result?.error) {
            showErrorToast(`${result.error} You can try again with "Start clients from the dashboard" in the menu.`, {
                logs: false
            });
        }
        await refreshRemoteStart?.();
        await refreshBackgroundSetting?.();
    } catch (error) {
        console.error('Could not ask about dashboard starts:', error);
    } finally {
        remoteStartAsking = false;
    }
}

function confirmNightly() {
    const modal = document.getElementById('nightly-confirm-modal');
    const okButton = document.getElementById('nightly-confirm-ok');
    const cancelButton = document.getElementById('nightly-confirm-cancel');
    if (!modal || !okButton || !cancelButton) return Promise.resolve(true);
    modal.classList.remove('auth-hidden');
    setBackgroundInert(true);
    okButton.focus();
    return new Promise((resolve) => {
        const close = (confirmed) => {
            modal.classList.add('auth-hidden');
            setBackgroundInert(false);
            okButton.removeEventListener('click', onConfirm);
            cancelButton.removeEventListener('click', onCancel);
            document.removeEventListener('keydown', onKeydown);
            document.getElementById('channel-nightly')?.focus();
            resolve(confirmed);
        };
        const onConfirm = () => close(true);
        const onCancel = () => close(false);
        const onKeydown = (event) => {
            if (event.key === 'Escape') close(false);
        };
        okButton.addEventListener('click', onConfirm);
        cancelButton.addEventListener('click', onCancel);
        document.addEventListener('keydown', onKeydown);
    });
}

async function selectChannel(channel) {
    if (channel === clientChannel || channelSwitching) return;
    if (channel === 'nightly' && !(await confirmNightly())) return;
    channelSwitching = true;
    renderChannel();
    try {
        if (
            channel === 'nightly' &&
            !(await prepareNightlyClient('You are still on Stable. Try again later.'))
        ) {
            return;
        }
        clientChannel = channel;
        const properties = await withProperties(async (latest) => {
            latest[CLIENT_CHANNEL] = channel;
            await window.electron.writeProperties(latest);
            return latest;
        });
        if (channel === 'stable') {
            await checkForClientUpdate(properties);
        } else {
            const updateBanner = document.querySelector('#update-available');
            if (updateBanner) updateBanner.style = 'display:none';
        }
    } finally {
        channelSwitching = false;
        renderChannel();
        document.getElementById(`channel-${clientChannel}`)?.focus();
    }
}

function setupChannelSwitch(properties) {
    clientChannel = properties?.[CLIENT_CHANNEL] === 'nightly' ? 'nightly' : 'stable';
    renderChannel();
    refreshNightlyInfo(false).then(() => refreshNightlyInfo(true));
    document.querySelectorAll('.channel-option').forEach((button) => {
        button.addEventListener('click', () => selectChannel(button.dataset.channel));
    });
}

/**
 * Checks if the client exists, and downloads it if it doesn't.
 *
 * @async
 * @param {*} version
 * @returns {Promise<{exists: boolean}>}
 */
async function downloadClientIfNotExist(version) {
    if (!(await window.electron.clientExists(version))) {
        window.electron.logError(
            `Client ${version} does not exist. Downloading...`
        );
        document.getElementById('loader-container').style.display = 'block';

        /** @type {{success: boolean, error?: string, path?: string}} */
        const result = await window.electron.downloadClient(version);
        if (result?.error) {
            window.electron.errorAlert(result.error);
            return { exists: false };
        }
    }
    window.electron.logError(`Client ${version} is ready.`);
    await populateAndSelectClientVersion(version);
    return { exists: true };
}

function startUpdateChecks() {
    if (iii) clearInterval(iii);
    iii = setInterval(async () => {
        const properties = await window.electron.readProperties();
        await checkForClientUpdate(properties);
        await refreshNightlyInfo(true);
        await syncFromMicrobot();
    }, 5 * 60 * 1000); // 5 minutes
}

function updateNowBtn() {
    document
        .querySelector('#update-now-btn')
        .addEventListener('click', async () => {
            if (iii) clearInterval(iii);
            document.querySelector('#update-available').style = 'display:none';
            document.getElementById('loader-container').style.display = 'block';
            // The banner holds the only Update Now button: bring it back so a failed update can be retried.
            const offerRetry = () => {
                startUpdateChecks();
                document.getElementById('loader-container').style.display =
                    'none';
                if (!isNightlyChannel()) {
                    document.querySelector('#update-available').style =
                        'display:flex';
                }
            };
            const clientVersion = rememberLatestClientVersion(
                await window.electron.fetchClientVersion()
            );
            if (!clientVersion) {
                offerRetry();
                window.electron.errorAlert(
                    'Could not check the latest client version. Check your internet connection and try again.'
                );
                return;
            }
            const result = await window.electron.downloadClient(clientVersion);
            if (result?.error) {
                window.electron.errorAlert(result.error);
                offerRetry();
                return;
            }

            await populateAndSelectClientVersion(clientVersion);

            // Update client field in properties to the latest version
            const properties = await window.electron.readProperties();
            properties['client'] = clientVersion;
            await window.electron.writeProperties(properties);

            startUpdateChecks();
            document.getElementById('loader-container').style.display = 'none';
        });
}

/**
 * Populate and select client version
 *
 * @async
 * @param {string} version
 */
async function populateAndSelectClientVersion(version) {
    // Extract the version
    version = extractVersion(version);

    // Refresh client versions list after download
    const orderedClientJars = await orderClientJarsByVersion();
    populateSelectElement('client', orderedClientJars);

    // Set the newly downloaded version as the selected value
    await selectClientVersion(version);
}

async function loadCustomClientJar() {
    const button = document.getElementById('load-custom-client');
    if (!button || button.disabled) return;
    button.disabled = true;
    try {
        const result = await window.electron.loadCustomClientJar();
        if (!result || result.canceled) return;
        if (result.error) {
            window.electron.errorAlert(result.error);
            return;
        }
        if (isNightlyChannel()) {
            await selectChannel('stable');
        }
        await populateAndSelectClientVersion(result.version);
        window.electron.logError(`Loaded custom client ${result.file}`);
    } catch (error) {
        window.electron.errorAlert(error?.message || String(error));
    } finally {
        button.disabled = false;
    }
}

function setupCustomClientJar() {
    const button = document.getElementById('load-custom-client');
    button?.removeEventListener('click', loadCustomClientJar);
    button?.addEventListener('click', loadCustomClientJar);
}

function renderCustomClientList(jars) {
    const list = document.getElementById('custom-clients-list');
    const empty = document.getElementById('custom-clients-empty');
    if (!list) return;
    const customJars = Array.isArray(jars)
        ? jars.filter((jar) => jar.kind === 'custom')
        : [];
    list.innerHTML = '';
    if (empty) empty.hidden = customJars.length > 0;
    for (const jar of customJars) {
        const row = document.createElement('li');
        row.className = 'custom-client-row';
        const details = document.createElement('div');
        details.className = 'custom-client-details';
        const name = document.createElement('span');
        name.className = 'custom-client-name';
        name.textContent = jar.label;
        const file = document.createElement('span');
        file.className = 'custom-client-file';
        file.textContent = jar.file;
        details.append(name, file);
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className =
            'profile-icon-button profile-delete-button custom-client-remove';
        remove.dataset.version = jar.version;
        remove.title = `Remove ${jar.file}`;
        remove.setAttribute('aria-label', `Remove ${jar.file}`);
        remove.innerHTML =
            '<svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18M6 6l12 12"></path></svg>';
        row.append(details, remove);
        list.appendChild(row);
    }
}

async function refreshClientJarListAfterRemoval() {
    const selectedFile = document.getElementById('client').value;
    const remaining = await orderClientJarsByVersion();
    populateSelectElement('client', remaining);
    const keep = remaining.find((jar) => jar.file === selectedFile);
    if (keep) {
        await selectClientVersion(keep.version);
        return;
    }
    if (remaining.length > 0) {
        await selectClientVersion(remaining[0].version);
        return;
    }
    const properties = await window.electron.readProperties();
    properties['version_pref'] = '0.0.0';
    await window.electron.writeProperties(properties);
}

function setupCustomClientManager() {
    const modal = document.getElementById('custom-clients-modal');
    const openButton = document.getElementById('manage-custom-clients');
    const closeButton = document.getElementById('custom-clients-close');
    const list = document.getElementById('custom-clients-list');
    const message = document.getElementById('custom-clients-error');
    if (!modal || !openButton || !list) return;

    const close = () => {
        modal.classList.add('auth-hidden');
        document.removeEventListener('keydown', closeOnEscape);
        openButton.focus();
    };
    const closeOnEscape = (event) => {
        if (event.key === 'Escape') close();
    };
    const showMessage = (text) => {
        if (!message) return;
        message.textContent = text;
        message.classList.remove('success');
    };

    openButton.addEventListener('click', async () => {
        showMessage('');
        renderCustomClientList(await orderClientJarsByVersion());
        modal.classList.remove('auth-hidden');
        document.addEventListener('keydown', closeOnEscape);
        closeButton?.focus();
    });
    closeButton?.addEventListener('click', close);
    modal.addEventListener('click', (event) => {
        if (event.target === modal) close();
    });
    list.addEventListener('click', async (event) => {
        const button = event.target.closest('.custom-client-remove');
        if (!button || button.disabled) return;
        const version = button.dataset.version;
        const jars = await orderClientJarsByVersion();
        const jar = jars.find(
            (entry) => entry.version === version && entry.kind === 'custom'
        );
        if (!jar) {
            showMessage('That custom client is no longer in the list.');
            return;
        }
        const confirmed = await window.electron.showConfirmationDialog(
            'Remove this custom client?',
            `This deletes ${jar.file} from your .microbot folder. This cannot be undone.`,
            'Remove custom client',
            'Remove',
            'Cancel',
            { type: 'warning', defaultId: 1, cancelId: 1 }
        );
        if (!confirmed) return;
        button.disabled = true;
        try {
            const result = await window.electron.removeCustomClientJar(version);
            if (result?.error) {
                showMessage(result.error);
                return;
            }
            await refreshClientJarListAfterRemoval();
            renderCustomClientList(await orderClientJarsByVersion());
            showMessage(`Removed ${jar.file}.`);
            if (message) message.classList.add('success');
        } catch (error) {
            showMessage(error?.message || String(error));
        } finally {
            button.disabled = false;
        }
    });
}

let refreshingClientJars = false;

/**
 * Rescan the .microbot folder and rebuild the version list. Keeps the current
 * pick; on a click, if exactly one new jar showed up, selects it instead.
 *
 * @param {boolean} quiet Window-focus rescan: no rebuild when nothing changed,
 *     no switching to new jars, no error dialogs.
 */
async function refreshClientJars(quiet = false) {
    const clientSelect = document.getElementById('client');
    const button = document.getElementById('refresh-clients');
    if (!clientSelect || refreshingClientJars || channelSwitching) return;
    refreshingClientJars = true;
    if (button) button.disabled = true;
    try {
        const before = [...clientSelect.options].map((o) => o.value);
        const jars = await orderClientJarsByVersion();
        const after = jars.map((jar) => jar.file);
        if (quiet && before.join('\n') === after.join('\n')) return;

        const previous = clientSelect.value;
        const added = after.filter((file) => !before.includes(file));
        populateSelectElement('client', jars);
        // Only a click may switch to a new jar; focus rescans also see jars that remote/profile starts download.
        const pick =
            !quiet && added.length === 1 ? added[0] : after.includes(previous) ? previous : after[0];
        if (pick) {
            clientSelect.value = pick;
            if (pick !== previous) {
                await updateVersionPreference({ target: { value: pick } });
            }
        }
    } catch (error) {
        if (!quiet) window.electron.errorAlert(error?.message || String(error));
    } finally {
        refreshingClientJars = false;
        if (button) button.disabled = false;
    }
}

function setupClientJarRefresh() {
    const button = document.getElementById('refresh-clients');
    button?.removeEventListener('click', onRefreshClientsClick);
    button?.addEventListener('click', onRefreshClientsClick);
    window.removeEventListener('focus', onWindowFocusRefreshClients);
    window.addEventListener('focus', onWindowFocusRefreshClients);
}

function onRefreshClientsClick() {
    return refreshClientJars(false);
}

function onWindowFocusRefreshClients() {
    return refreshClientJars(true);
}

/**
 * Select client version select element value
 *
 * @async
 * @param {string} version - The version to select (e.g. "1.9.9.1")
 */
async function selectClientVersion(version) {
    const clientSelect = document.getElementById('client');
    for (let i = 0; i < clientSelect.options.length; i++) {
        if (extractVersion(clientSelect.options[i].value) === version) {
            clientSelect.selectedIndex = i;
            clientSelect.value = clientSelect.options[i].value;
            break;
        }
    }
    await updateVersionPreference({
        target: { value: version }
    });
}

function reminderMeLaterBtn() {
    document
        .querySelector('#remind-me-later-btn')
        .addEventListener('click', async () => {
            document.querySelector('#update-available').style = 'display:none';
        });
}

function getProxyValues() {
    // Get the value of the proxy IP; a removed-proxy placeholder is not an address
    const value = document.getElementById('proxy-ip')?.value || '';
    return { proxyIp: value === MISSING_PROXY ? '' : value };
}

function getHwidSpoofPreference() {
    const checkbox = document.getElementById('hwid-spoof');
    return checkbox ? checkbox.checked : false;
}

function getClientRamPreference() {
    const ramSelect = document.getElementById('client-ram');
    if (!ramSelect) {
        return DEFAULT_CLIENT_RAM;
    }

    return sanitizeRamPreference(ramSelect.value);
}

function startLoading(event) {
    const button = event.target;
    button.classList.add('loading');

    setTimeout(() => {
        button.classList.remove('loading');
    }, 1000);
}

/**
 * Reads the current preferred version and selects it on the launcher UI.
 *
 * @async
 * @param {*} properties
 */
async function setVersionPreference(properties) {
    if (
        properties &&
        properties['version_pref'] &&
        properties['version_pref'] !== '0.0.0'
    ) {
        await selectClientVersion(properties['version_pref']);
    } else {
        await updateVersionPreference({
            target: { value: document.getElementById('client').value }
        });
    }

    /**
     * Remove any other listeners before adding a new one
     */
    const clientSelect = document.getElementById('client');
    clientSelect.replaceWith(clientSelect.cloneNode(true));

    document
        .getElementById('client')
        .addEventListener('change', async (event) => {
            await updateVersionPreference(event);
        });
}

async function updateVersionPreference(event) {
    const selectedValue = extractVersion(event.target.value);
    const properties = await window.electron.readProperties();
    properties['version_pref'] = selectedValue;
    await window.electron.writeProperties(properties);
}

async function titlebarButtons() {
    document.getElementById('minimize-btn').addEventListener('click', () => {
        window.electron.minimizeWindow();
    });

    document.getElementById('maximize-btn').addEventListener('click', () => {
        window.electron.maximizeWindow();
    });

    document.getElementById('close-btn').addEventListener('click', () => {
        window.electron.closeLauncher();
    });
}

/**
 * Updates the profile selector based on the selected character or default settings
 *
 * @async
 * @returns {Promise<void>}
 */
async function updateProfileBasedOnCharacter() {
    const characterSelect = document.getElementById('character');
    const selectedAccountId = characterSelect?.value;
    const profileSelect = document.getElementById('profile');

    if (
        selectedAccountId &&
        selectedAccountId !== 'none' &&
        accounts.length > 0
    ) {
        const selectedAccount = accounts.find(
            (acc) => acc.accountId === selectedAccountId
        );
        profileSelect.value = effectiveProfile(selectedAccount);
    } else {
        profileSelect.value = (await window.electron.readProperties())[DEFAULT_PROFILE_KEY] || 'default';
    }
}

async function persistSelectedAccount(accountId) {
    try {
        const props = await window.electron.readProperties();
        if (!accountId || accountId === 'none') {
            if (props['selected_account']) {
                delete props['selected_account'];
                await window.electron.writeProperties(props);
            }
            return;
        }
        if (props['selected_account'] !== accountId) {
            props['selected_account'] = accountId;
            await window.electron.writeProperties(props);
        }
    } catch (err) {
        window.electron.logError(`Failed to persist selected account: ${err?.message || err}`);
    }
}

async function restoreSelectedAccountIfAny() {
    try {
        const props = await window.electron.readProperties();
        const saved = props['selected_account'];
        if (!saved) return;
        const exists = accounts.some((a) => a.accountId === saved);
        if (!exists) {
            delete props['selected_account'];
            await window.electron.writeProperties(props);
            return;
        }
        restoringSelectedAccount = true;
        updateCharacterSelection(saved, { suppressRender: true });
        restoringSelectedAccount = false;
        await updateProfileBasedOnCharacter();
    } catch (err) {
        window.electron.logError(`Failed to restore selected account: ${err?.message || err}`);
    }
}

async function initUI(properties) {
    updateNowBtn();
    reminderMeLaterBtn();
    titlebarButtons();
    setupHamburgerMenu();

    document.getElementById('old-login-help')?.addEventListener('click', () => window.openSetupGuide?.('Old login'));

    // Setup play button for Jagex accounts
    const playJagexButton = document.getElementById('play');
    playJagexButton?.removeEventListener('click', playButtonClickHandler);
    playJagexButton?.addEventListener('click', playButtonClickHandler);

    const accountsData = await safeReadAccounts();
    accounts = accountsData ?? [];
    await selectStartupAccount(accountsData);

    const orderedClientJars = await orderClientJarsByVersion();
    populateSelectElement('client', orderedClientJars);

    // Get profiles and initialize profile selector
    const profiles = await window.electron.listProfiles();
    populateProfileSelector(profiles, null);

    // Update the profile based on the selected character
    await updateProfileBasedOnCharacter();

    await setVersionPreference(properties);
    setupChannelSwitch(properties);
    setupCustomClientJar();
    setupCustomClientManager();
    setupClientJarRefresh();
    document.querySelector('.game-info').style = 'display:block';

    await setupRamInput();
    await setupHwidSpoofInput();
    setupAccountDashboardSwitch();
    await setupProxyInput();

    setupRefreshAccountsButton();
}

async function setupMenuToggle(item, setting, hideMenu, afterChange = () => {}, mirror = null) {
    if (!item || !setting) return null;
    const render = (enabled) => {
        item.setAttribute('aria-checked', enabled ? 'true' : 'false');
        if (mirror) mirror.input.checked = Boolean(enabled);
    };
    const refresh = async () => {
        try {
            const status = await setting.status();
            render(status?.enabled);
            if (mirror) toggleClass(mirror.row, 'hidden', !status?.signedIn || status?.available === false);
        } catch (error) {
            console.error('Could not read a launcher setting:', error);
        }
    };
    await refresh();
    const save = async (next) => {
        hideMenu();
        try {
            const result = await setting.setEnabled(next);
            render(result?.enabled);
            if (result?.error) showErrorToast(result.error, { logs: false });
            else await afterChange();
        } catch (error) {
            render(item.getAttribute('aria-checked') === 'true');
            showErrorToast('Could not save the setting.', { logs: false });
        }
    };
    const toggle = () => save(item.getAttribute('aria-checked') !== 'true');
    mirror?.input.addEventListener('change', () => save(mirror.input.checked));
    item.addEventListener('click', toggle);
    item.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        toggle();
    });
    return refresh;
}

/**
 * Setup the hamburger menu for the app.
 * Has some functional behavior for showing and hiding the menu
 * depending on user interaction.
 * @returns {void}
 */
function setupHamburgerMenu() {
    const menuBtn = document.getElementById('menu-btn');
    const menu = document.getElementById('app-menu');
    if (!menuBtn || !menu) return;

    const hideMenu = () => {
        if (!menu.classList.contains('hidden')) {
            menu.classList.add('hidden');
            menu.setAttribute('aria-hidden', 'true');
            menu.classList.remove('closing');
        }
    };

    const showMenu = () => {
        menu.classList.remove('hidden');
        menu.setAttribute('aria-hidden', 'false');
    };

    menuBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (menu.classList.contains('hidden')) showMenu();
        else hideMenu();
    });

    // if clicked outside we hide the menu
    document.addEventListener('click', (e) => {
        if (!menu.contains(e.target) && e.target !== menuBtn) {
            hideMenu();
        }
    });

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') hideMenu();
    });

    menu.querySelector('[data-action="setup-guide"]')?.addEventListener('click', () => {
        hideMenu();
        window.openSetupGuide?.();
    });

    const remoteItem = menu.querySelector('[data-action="remote-start"]');
    let refreshRemote = null;
    setupMenuToggle(menu.querySelector('[data-action="run-in-background"]'), window.electron.background, hideMenu, async () => {
        const wasOn = remoteItem?.getAttribute('aria-checked') === 'true';
        await refreshRemote?.();
        if (wasOn && remoteItem?.getAttribute('aria-checked') !== 'true') {
            showErrorToast('Starting clients from the dashboard is now off too. It needs the launcher to keep running in the tray.', {
                logs: false
            });
        }
    }).then((refreshBackground) => {
        refreshBackgroundSetting = refreshBackground;
        const mirror = { input: $('remote-start-switch'), row: $('remote-start-row') };
        setupMenuToggle(remoteItem, window.electron.remoteStart, hideMenu, () => refreshBackground?.(),
            mirror.input && mirror.row ? mirror : null).then((refresh) => {
            refreshRemote = refresh;
            refreshRemoteStart = refresh;
        });
    });

    menu.querySelectorAll('.submenu-item').forEach((item) => {
        item.addEventListener('click', async (e) => {
            const key = item.getAttribute('data-location');
            if (key) {
                const res = await window.electron.openLocation(key);
                if (res?.error) {
                    window.electron.errorAlert(res.error);
                }
            }
            hideMenu();
        });
    });

    let hideTimeout = null;
    const scheduleHide = () => {
        hideTimeout = setTimeout(() => hideMenu(), 200);
    };
    const cancelHide = () => {
        if (hideTimeout) {
            clearTimeout(hideTimeout);
            hideTimeout = null;
        }
    };

    menu.addEventListener('pointerleave', () => {
        // Mark as closing to keep submenu visible until root hides
        if (!menu.classList.contains('closing')) menu.classList.add('closing');
        scheduleHide();
    });
    menu.addEventListener('pointerenter', () => {
        cancelHide();
        menu.classList.remove('closing');
    });
}

/**
 * Check for client updates and prompt the user if necessary.
 *
 * @async
 * @param {MicrobotProperties} properties - The properties object containing client information.
 */
async function checkForClientUpdate(properties) {
    if (isNightlyChannel()) return;
    const clientVersion = rememberLatestClientVersion(
        await window.electron.fetchClientVersion()
    );
    if (!clientVersion) {
        window.electron.logError(
            'Could not check the latest client version; skipping the update check.'
        );
        return;
    }
    window.electron.logError(
        `Current client version: ${clientVersion}, properties client version: ${properties['client']}`
    );

    /** @type {Array<string>} List of available client jars in the Microbot directory. */
    const listOfJars = await window.electron.listJars();

    if (listOfJars.length === 0) {
        window.electron.logError(
            'No client jars found. Please download a client.'
        );
    } else {
        window.electron.logError(
            `Available client jars: ${listOfJars.join(', ')}`
        );
    }
    if (
        await shouldPromptForClientDownload(
            clientVersion,
            listOfJars
        )
    ) {
        document.querySelector('#update-available').style = 'display:flex';
    }
}

const LANDING_PAGE_URL = 'https://www.themicrobot.com?source=launcher';
let embeddedPageReady = false;
let embeddedPageRequest = 0;

/**
 * Show the Microbot dashboard in the embedded webview while signed in, and the landing page otherwise.
 *
 * @param {{reload?: boolean, landing?: boolean}} [options] reload: load the target again even if it is already showing.
 * landing: show the landing page even while signed in.
 */
async function updateEmbeddedPage({ reload = false, landing = false } = {}) {
    const webview = document.getElementById('website');
    if (!webview || !embeddedPageReady) return;
    const request = ++embeddedPageRequest;
    let target = LANDING_PAGE_URL;
    if (!landing && currentSessionEmail && apiAuthEnabled) {
        try {
            const result = await window.electron.dashboard.open();
            if (result?.url) target = result.url;
        } catch (error) {
            console.error('Could not open the dashboard:', error);
        }
    }
    if (request !== embeddedPageRequest) return;
    if (!reload && webview.dataset.target === target) return;
    webview.dataset.target = target;
    webview.src = target;
}

// Mirrors the .sidebar scrollbar in css/styles.css; auto width/color lets the webkit rules apply.
// Shorthand + !important: the dashboard sets its own ::-webkit-scrollbar-thumb { background: ... }.
function webviewScrollbarCss(style) {
    const v = (name) => style.getPropertyValue(name).trim();
    return `html, body { scrollbar-width: auto !important; scrollbar-color: auto !important; }
        ::-webkit-scrollbar { width: 10px; height: 10px; }
        ::-webkit-scrollbar-track { background: transparent !important; }
        ::-webkit-scrollbar-corner { background: transparent !important; }
        ::-webkit-scrollbar-thumb { background: ${v('--line-strong')} padding-box !important; border: 2px solid transparent; border-radius: 6px; }
        ::-webkit-scrollbar-thumb:hover { background: ${v('--gold-soft')} padding-box !important; }
        ::-webkit-scrollbar-thumb:active { background: ${v('--gold')} padding-box !important; }`;
}

let scrollbarCssKey = null;
let scrollbarPageLoaded = false; // set at dom-ready, so a theme change during the first insert still restyles (runs queue)
let scrollbarRun = Promise.resolve();
let scrollbarWaiting = false;
// One restyle at a time so the key always names the last sheet inserted; a burst of
// theme changes collapses into one more run, which reads the colours when it starts.
function applyWebviewScrollbar(webview) {
    if (scrollbarWaiting) return scrollbarRun;
    scrollbarWaiting = true;
    scrollbarRun = scrollbarRun.then(async () => {
        scrollbarWaiting = false;
        const old = scrollbarCssKey;
        try {
            const key = await webview.insertCSS(webviewScrollbarCss(getComputedStyle(document.documentElement)));
            if (old) await webview.removeInsertedCSS(old).catch(() => {});
            scrollbarCssKey = key;
        } catch (err) {
            console.error('insertCSS failed', err);
        }
    });
    return scrollbarRun;
}

/**
 * Initialize the webview for the embedded site.
 * On the Microbot landing page it manipulates some elements
 * so it looks more integrated with the launcher.
 */
function loadLandingPageWebview() {
    const webview = document.getElementById('website');
    const webviewOverlay = document.getElementById('embed-overlay');
    if (webview) {
        // only restyle once the page has loaded
        window.addEventListener('theme-changed', () => scrollbarPageLoaded && applyWebviewScrollbar(webview));
        embeddedPageReady = true;
        updateEmbeddedPage();
        window.electron.ipcRenderer.receive('dashboard:reload', () => updateEmbeddedPage({ reload: true }));
        window.electron.ipcRenderer.receive('dashboard:unavailable', () => updateEmbeddedPage({ landing: true }));
        webview.addEventListener('dom-ready', () => {
            scrollbarPageLoaded = true;
            scrollbarCssKey = null; // a navigation drops the old CSS
            applyWebviewScrollbar(webview);
            window.Christmas?.decorateWebview(webview);
            if (!webview.getURL().startsWith('https://www.themicrobot.com')) {
                webviewOverlay?.classList.add('hidden');
                return;
            }
            try {
                webview
                    .executeJavaScript(
                        `(() => {
                            try {
                                const topDiscordHeaderContainer = document.querySelector("body > header > div.c-events-block.py-2 > div");
                                if (topDiscordHeaderContainer) topDiscordHeaderContainer.remove();
                                const topSeparator = document.querySelector("body > header > div.c-border-red.mb-2");
                                if (topSeparator) topSeparator.remove();
                                const cookieBanner = document.getElementById("cookie-banner");
                                if (cookieBanner) cookieBanner.remove();
                                const navContainer = document.querySelector("body > header > nav > div");
                                if (navContainer) navContainer.style.maxWidth = "100%";
                                const bodyHero = document.querySelector("body > main > section.c-main-header.c-main-header--home.py-5.d-flex.flex-column.justify-content-center");
                                if (bodyHero) bodyHero.style.minHeight = "600px";
                            } catch (err) {
                                console.error('Webview DOM manipulation error:', err);
                            }
                            return true; // signal completion
                        })();`
                    )
                    .then(() => {
                        setTimeout(() => {
                            if (webviewOverlay) {
                                webviewOverlay.classList.add('hidden');
                                const removeAfter = () => {
                                    webviewOverlay?.removeEventListener(
                                        'transitionend',
                                        removeAfter
                                    );
                                };
                                webviewOverlay.addEventListener(
                                    'transitionend',
                                    removeAfter
                                );
                            }
                        }, 50);
                    })
                    .catch((err) =>
                        console.error('executeJavaScript failed', err)
                    );
            } catch (injectionError) {
                console.error('Failed to inject into webview:', injectionError);
                if (webviewOverlay) {
                    webviewOverlay.classList.add('hidden');
                }
            }
        });
    }
}

/**
 * Order the client jars by version from latest to oldest.
 *
 * @async
 * @returns {Promise<Array<{file: string, version: string, kind: string, label: string}>>} Ordered client jars: official versions newest first, then custom jars.
 */
async function orderClientJarsByVersion() {
    const clientJars = await window.electron.listClientJars(
        latestClientVersion
    );
    return Array.isArray(clientJars) ? clientJars : [];
}

/**
 * Remembers a fetched latest client version and returns it.
 * A failed fetch ({ error }) returns null: the latest version is unknown, and the remembered one may be out of date.
 */
function rememberLatestClientVersion(version) {
    if (typeof version === 'string' && version) {
        latestClientVersion = version;
        return version;
    }
    return null;
}

/**
 * Check if the latest client available is installed.
 * If not, make sure it's not written on properties file so it can be prompted
 * for re-download again.
 *
 * @async
 * @param {string} latestClientVersion - The version of the latest client available.
 * @param {Array<string>} installedClientVersions - The list of installed client versions.
 * @returns {Promise<boolean>} True if the latest client is installed, false otherwise.
 */
async function shouldPromptForClientDownload(
    latestClientVersion,
    installedClientVersions
) {
    // Read the settings now, in the queue: ones read before the version check may be out of date.
    return withProperties(async (properties) => {
        const isLatestInstalled = installedClientVersions.some(
            (file) => extractVersion(file) === latestClientVersion
        );
        const isClientVersionOnPropertiesLatest =
            properties['client'] === latestClientVersion;

        // Latest version is installed, set on properties if not already set
        if (isLatestInstalled) {
            if (!isClientVersionOnPropertiesLatest) {
                properties['client'] = latestClientVersion;
                await window.electron.writeProperties(properties);
            }
            return false;
        }

        /**
         * Latest version is not installed.
         * Properties file is out of sync (e.g., client JAR was deleted).
         * Correct the properties to the latest version actually installed.
         */
        if (isClientVersionOnPropertiesLatest) {
            const orderedClientJars = await orderClientJarsByVersion();
            if (orderedClientJars.length > 0) {
                const newestOfficial =
                    orderedClientJars.find((jar) => jar.kind === 'official') ||
                    orderedClientJars[0];
                properties['client'] = newestOfficial.version;
            } else {
                properties['client'] = '0.0.0';
            }
            await window.electron.writeProperties(properties);
        }

        // Latest is not installed, prompt for download.
        return true;
    });
}

/**
 * Check if the selected client version is outdated compared to the latest version
 * available before launch.
 *
 * If it is outdated, prompt the user to either skip the latest version or
 * download/launch the latest version.
 *
 * @async
 */
async function checkForOutdatedLaunch() {
    if (isNightlyChannel()) return;
    const selectedFile = document.getElementById('client').value;
    const selectedVersion = extractVersion(selectedFile);
    const latestVersion = extractVersion(
        rememberLatestClientVersion(
            await window.electron.fetchClientVersion()
        )
    );

    if (!latestVersion) {
        window.electron.logError(
            `Could not check the latest client version; launching ${selectedVersion} without the outdated-version check.`
        );
        return;
    }
    window.electron.logError(
        `Selected version: ${selectedVersion}, Latest version: ${latestVersion}`
    );
    const selectedJar = (await orderClientJarsByVersion()).find(
        (jar) => jar.file === selectedFile
    );
    if (selectedJar?.kind === 'custom') {
        window.electron.logError(
            `Launching custom client ${selectedVersion}; latest official is ${latestVersion}`
        );
        return;
    }
    if (
        selectedVersion !== latestVersion &&
        latestVersion !== sessionStorage.getItem('skippedVersion')
    ) {
        // Show confirmation dialog
        // Proceed = Skip latest version
        const userWantsToProceed = await window.electron.showConfirmationDialog(
            'Do you want to proceed?',
            `You are about to launch an older version (${selectedVersion}).\r\rThe latest version is ${latestVersion}.`,
            'Outdated Version Warning',
            'Skip latest version',
            'Launch with the latest version'
        );
        window.electron.logError(`User chose: ${userWantsToProceed}`);

        if (userWantsToProceed) {
            // User chose to skip the latest version
            sessionStorage.setItem('skippedVersion', latestVersion);
        } else {
            // User chose to launch with the latest version, download if not exist
            await downloadClientIfNotExist(latestVersion);
        }
    }
}

async function setupHwidSpoofInput() {
    const checkbox = document.getElementById('hwid-spoof');
    if (!checkbox) {
        return;
    }

    await syncHwidSpoofSwitch();

    checkbox.addEventListener('change', async () => {
        const account = selectedJagexAccount();
        if (account) {
            const wanted = checkbox.checked;
            const result = await window.electron.setHwidSpoofJagexAccount(account.accountId, wanted);
            if (result?.error) {
                window.electron.logError(`Could not save hwidSpoof: ${result.error}`);
                window.electron.errorAlert(`Couldn't save the hardware ID setting for ${shownName(account, 'this account')}. Try again.`);
            } else {
                currentEntry(account).hwidSpoof = wanted;
            }
            // another account may have been picked while this saved: show whatever is selected now
            await syncHwidSpoofSwitch();
            return;
        }
        // no account selected: this is the default for accounts that never chose
        const latestProperties = await window.electron.readProperties();
        latestProperties['hwid_spoof'] = checkbox.checked ? 'true' : 'false';
        await window.electron.writeProperties(latestProperties);
    });
}

// same rule as libs/start-options.js hwidSpoofFor, which the dashboard launches use
async function syncHwidSpoofSwitch() {
    const checkbox = document.getElementById('hwid-spoof');
    if (!checkbox) return;
    const properties = await window.electron.readProperties();
    // read after the wait: the account selected now, not the one selected when this started
    const account = selectedJagexAccount();
    checkbox.checked = typeof account?.hwidSpoof === 'boolean' ? account.hwidSpoof : properties['hwid_spoof'] === 'true';
}

let accountDashboardRequest = 0;

async function refreshAccountDashboardSwitch() {
    const row = $('account-dashboard-row');
    const input = $('account-dashboard');
    if (!row || !input) return;
    const request = ++accountDashboardRequest;
    const accountId = $('character')?.value;
    const account = accounts.find((entry) => entry.accountId === accountId);
    if (!account || !window.electron?.alerts?.accountStatus) {
        row.hidden = true;
        return;
    }
    let status = null;
    try {
        status = await window.electron.alerts.accountStatus([accountId]);
    } catch (error) {
        status = null;
    }
    if (request !== accountDashboardRequest) return;
    if (!status?.available) {
        row.hidden = true;
        return;
    }
    const name = account.displayName?.trim() || 'this Jagex account';
    input.dataset.accountId = accountId;
    input.checked = status.enabled?.[accountId] !== false;
    input.setAttribute('aria-label', `Show ${name} on the Microbot dashboard`);
    row.hidden = false;
}

function setupAccountDashboardSwitch() {
    const input = $('account-dashboard');
    if (!input) return;
    input.addEventListener('change', async () => {
        const accountId = input.dataset.accountId;
        if (!accountId) return;
        const wanted = input.checked;
        input.disabled = true;
        let result = null;
        try {
            result = await window.electron.alerts.setAccountEnabled(accountId, wanted);
        } catch (error) {
            result = { error: 'Could not save the dashboard setting.' };
        } finally {
            input.disabled = false;
        }
        if (input.dataset.accountId !== accountId) return;
        input.checked = typeof result?.enabled === 'boolean' ? result.enabled : !wanted;
        if (result?.error) showErrorToast(result.error, { logs: false });
    });
    refreshAccountDashboardSwitch();
}

/**
 * Check if there is a saved Proxy IP as a cookie and set it to the input field.
 * Also setup Proxy IP input field for change events so we can save to a cookie
 * and persist the value between sessions.
 */
async function setupRamInput() {
    const ramSelect = document.getElementById('client-ram');
    if (!ramSelect) {
        return;
    }

    const properties = await window.electron.readProperties();
    const savedPreference = sanitizeRamPreference(properties['client_ram']);

    if (savedPreference !== properties['client_ram']) {
        properties['client_ram'] = savedPreference;
        await window.electron.writeProperties(properties);
    }

    ensureRamOption(ramSelect, sanitizeRamPreference(ownLaunchSetting(selectedJagexAccount(), 'clientRam') || savedPreference));

    const persistPreference = async (rawValue) => {
        const normalized = sanitizeRamPreference(rawValue);
        ensureRamOption(ramSelect, normalized);

        const account = selectedJagexAccount();
        if (account) {
            if (account.clientRam !== normalized && !(await saveLaunchSetting(account, 'clientRam', normalized))) {
                const shown = selectedJagexAccount() || account;
                ensureRamOption(ramSelect, sanitizeRamPreference(shown.clientRam));
            }
            return;
        }

        const latestProperties = await window.electron.readProperties();
        if (latestProperties['client_ram'] !== normalized) {
            latestProperties['client_ram'] = normalized;
            await window.electron.writeProperties(latestProperties);
        }
    };

    ramSelect.addEventListener('change', async (event) => {
        await persistPreference(event.target.value);
    });

    ramSelect.addEventListener('blur', async (event) => {
        await persistPreference(event.target.value);
    });
}

const PROXIES_KEY = 'proxies';
const PROXY_URI_PATTERN = /^([a-z][a-z0-9+.-]*):\/\/(?:(.*)@)?([^@/]+)\/?$/i;
const SUPPORTED_PROXY_SCHEMES = ['socks', 'socks5'];
const INVALID_PROXY_HELP = 'Only SOCKS5 proxies work. Use ip:port, ip:port:user:password or socks5://user:password@ip:port.';
let propertiesQueue = Promise.resolve();

function withProperties(task) {
    const run = propertiesQueue.then(async () => task(await window.electron.readProperties()));
    propertiesQueue = run.catch(() => {});
    return run;
}

function parseHostPort(value) {
    const match = value.match(/^(\[[0-9a-f:.]+\]|[a-z0-9.-]+):(\d+)$/i);
    if (!match) return null;
    const port = Number(match[2]);
    if (port < 1 || port > 65535) return null;
    return { host: match[1], port };
}

function parseProxyEndpoint(address) {
    if (typeof address !== 'string') return null;
    const value = address.trim();
    if (value === '') return null;
    if (value.includes('://')) {
        const match = value.match(PROXY_URI_PATTERN);
        if (!match || !SUPPORTED_PROXY_SCHEMES.includes(match[1].toLowerCase())) return null;
        const endpoint = parseHostPort(match[3]);
        return endpoint && { ...endpoint, hasLogin: Boolean(match[2]) };
    }
    if (value.includes('@')) {
        if (value.split(':').length !== 3) return null;
        const endpoint = parseHostPort(value.slice(value.lastIndexOf('@') + 1));
        return endpoint && { ...endpoint, hasLogin: true };
    }
    const parts = value.split(':');
    if (parts.length !== 2 && parts.length < 4) return null;
    const endpoint = parseHostPort(`${parts[0]}:${parts[1]}`);
    return endpoint && { ...endpoint, hasLogin: parts.length >= 4 };
}

// Same rule as libs/rented-proxies.js.
function rentalKey(address) {
    const value = typeof address === 'string' ? address.trim() : '';
    const line = value.match(/^([a-z0-9.-]+:\d+):(mb-[0-9a-f]{20}):.+$/i);
    if (line) return `${line[1]}|${line[2]}`.toLowerCase();
    const uri = value.match(/^(?:socks5?:\/\/)?(mb-[0-9a-f]{20}):.*@([a-z0-9.-]+:\d+)\/?$/i);
    return uri ? `${uri[2]}|${uri[1]}`.toLowerCase() : null;
}

function currentRentalAddress(proxies, address) {
    const key = rentalKey(address);
    return (key && proxies.find((proxy) => rentalKey(proxy.address) === key)?.address) || null;
}

function parseProxyLine(line) {
    const value = line.trim();
    if (parseProxyEndpoint(value)) return { name: '', address: value };
    const separator = value.indexOf('|');
    if (separator === -1) return null;
    const name = value.slice(0, separator).trim();
    const address = value.slice(separator + 1).trim();
    return parseProxyEndpoint(address) ? { name, address } : null;
}

function proxyLocation(proxy) {
    const endpoint = parseProxyEndpoint(proxy.address);
    return endpoint ? `${endpoint.host}:${endpoint.port}` : 'Unsupported proxy';
}

function proxyLabel(proxy) {
    const location = proxyLocation(proxy);
    return proxy.name ? `${proxy.name} (${location})` : location;
}

function readSavedProxies(properties) {
    const saved = Array.isArray(properties?.[PROXIES_KEY]) ? properties[PROXIES_KEY] : [];
    const proxies = [];
    for (const entry of saved) {
        const address = typeof entry?.address === 'string' ? entry.address.trim() : '';
        if (address === '' || proxies.some((proxy) => proxy.address === address)) continue;
        const proxy = { name: typeof entry.name === 'string' ? entry.name.trim() : '', address };
        if (typeof entry.planId === 'string' && entry.planId) proxy.planId = entry.planId;
        proxies.push(proxy);
    }
    return proxies;
}

function rotatedPlanAddress(proxies, address) {
    const old = parseProxyEndpoint(address);
    if (!old) return null;
    const match = proxies.find((proxy) => {
        if (!proxy.planId) return false;
        const endpoint = parseProxyEndpoint(proxy.address);
        return endpoint && endpoint.host === old.host && endpoint.port === old.port;
    });
    return match ? match.address : null;
}

async function syncFromMicrobot() {
    await syncPlanProxies();
    void syncOrderedAccounts().then(() => window.microbotAccountCreation?.refresh());
}

async function syncOrderedAccounts() {
    if (!window.electron?.syncOrderedAccounts) return;
    try {
        const { expired } = await window.electron.syncOrderedAccounts();
        if (expired > 0) {
            showErrorToast(
                `${expired === 1 ? 'An account' : `${expired} accounts`} from Microbot couldn't be added, because the saved sign-in ended. If you bought it, log in here with the login on the Game accounts page of the dashboard. If you created it, contact us on Discord.`,
                { logs: false }
            );
        }
    } catch (error) {
        console.warn('Could not add ordered accounts', error);
    }
}

async function syncPlanProxies() {
    if (!window.electron?.planProxies) return;
    try {
        const { plan } = await window.electron.planProxies.list();
        if (!Array.isArray(plan)) return;
        await withProperties(async (properties) => {
            const proxies = readSavedProxies(properties);
            const selected = typeof properties['proxyip'] === 'string' ? properties['proxyip'].trim() : '';
            const result = await window.electron.planProxies.merge({ proxies, selected, plan });
            if (!result?.changed || !Array.isArray(result.proxies)) return;
            properties[PROXIES_KEY] = result.proxies;
            properties['proxyip'] = typeof result.selected === 'string' ? result.selected : selected;
            await window.electron.writeProperties(properties);
            renderProxySelect(result.proxies, properties['proxyip']);
            renderProxyList(result.proxies, properties['proxyip']);
            window.refreshRuneliteCharacters?.();
        });
        const rented = plan.map((proxy) => proxy.address).filter(rentalKey);
        if (rented.length > 0) await window.electron.updateRentedProxies?.(rented);
    } catch (error) {
        console.warn('Could not sync plan proxy IPs', error);
    }
}

function saveProxies(update, { renderList = true } = {}) {
    return withProperties(async (properties) => {
        const proxies = readSavedProxies(properties);
        const selected = typeof properties['proxyip'] === 'string' ? properties['proxyip'].trim() : '';
        const next = update({ proxies, selected });
        const listed = (address) => address === '' || next.proxies.some((proxy) => proxy.address === address);
        next.selected = listed(next.selected) ? next.selected : listed(selected) ? selected : '';
        properties[PROXIES_KEY] = next.proxies;
        properties['proxyip'] = next.selected;
        await window.electron.writeProperties(properties);
        renderProxySelect(next.proxies, next.selected);
        if (renderList) renderProxyList(next.proxies, next.selected);
        window.refreshRuneliteCharacters?.();
        return next;
    });
}

function renderProxySelect(proxies, selected) {
    const proxySelect = document.getElementById('proxy-ip');
    if (!proxySelect) return;
    // the selected account's own choice beats the launcher-wide one on every redraw (proxy manager, plan sync)
    knownProxies = proxies;
    window.microbotAccountCreation?.setProxies(proxies.map((proxy) => ({ address: proxy.address, label: proxyLabel(proxy), location: proxyLocation(proxy) })));
    const launch = ownLaunchSetting(selectedJagexAccount(), 'launchProxy');
    if (launch) selected = resolvedLaunchProxy(launch, proxies);
    proxySelect.innerHTML = '';
    const noProxy = document.createElement('option');
    noProxy.value = '';
    noProxy.textContent = 'No proxy';
    proxySelect.appendChild(noProxy);
    for (const proxy of proxies) {
        const option = document.createElement('option');
        option.value = proxy.address;
        option.textContent = proxyLabel(proxy);
        proxySelect.appendChild(option);
    }
    const selectedProxy = proxies.find((proxy) => proxy.address === selected);
    const missing = launch === MISSING_PROXY || (launch && launch !== DIRECT_PROXY && !selectedProxy);
    if (missing) {
        // the account's saved proxy is gone: say so instead of showing No proxy, so picking No proxy saves direct
        const gone = document.createElement('option');
        gone.value = MISSING_PROXY;
        gone.textContent = 'Proxy removed: pick one';
        gone.disabled = true;
        proxySelect.appendChild(gone);
        proxySelect.value = MISSING_PROXY;
    } else {
        proxySelect.value = selectedProxy ? selected : '';
    }
    // the other entries say who else uses them; the chosen one keeps its plain name, so the closed menu looks as before
    for (const option of Array.from(proxySelect.options)) {
        if (option.value !== proxySelect.value) option.textContent += usedByText(proxyUsers(option.value));
    }
    proxySelect.title = missing ? 'Proxy removed: pick one' : selectedProxy ? proxyLabel(selectedProxy) : 'Connect without a proxy';
}

function focusProxyRow(index, selector) {
    const rows = document.querySelectorAll('#proxy-list .proxy-row');
    const row = rows[Math.min(index, rows.length - 1)];
    const target = row?.querySelector(selector) || document.getElementById('proxy-add-input');
    target?.focus();
}

function renderProxyList(proxies, selected) {
    const list = document.getElementById('proxy-list');
    const empty = document.getElementById('proxy-list-empty');
    if (!list) return;
    // with an account selected, "In use" marks that account's own proxy, not the one new accounts start with
    const account = selectedJagexAccount();
    if (account) selected = resolvedLaunchProxy(ownLaunchSetting(account, 'launchProxy'), proxies);
    list.innerHTML = '';
    if (empty) empty.style.display = proxies.length === 0 ? 'block' : 'none';
    proxies.forEach((proxy, index) => {
        const endpoint = parseProxyEndpoint(proxy.address);
        const inUse = proxy.address === selected;
        const row = document.createElement('li');
        row.className = inUse ? 'proxy-row in-use' : 'proxy-row';

        const details = document.createElement('div');
        details.className = 'proxy-row-details';
        const nameInput = document.createElement('input');
        nameInput.className = 'proxy-row-name';
        nameInput.type = 'text';
        nameInput.value = proxy.name;
        nameInput.placeholder = 'Add a name';
        nameInput.setAttribute('aria-label', `Name for ${proxyLocation(proxy)}`);
        const location = document.createElement('span');
        location.className = endpoint ? 'proxy-row-location' : 'proxy-row-location invalid';
        const loginNote = endpoint?.hasLogin ? ' · with login' : '';
        location.textContent = proxy.planId
            ? `${proxyLocation(proxy)} · from Microbot`
            : `${proxyLocation(proxy)}${loginNote}`;
        details.append(nameInput, location);

        const useButton = document.createElement('button');
        useButton.type = 'button';
        useButton.className = 'proxy-row-use';
        useButton.textContent = inUse ? 'In use' : 'Use';
        useButton.disabled = inUse;
        useButton.addEventListener('click', async () => {
            const account = selectedJagexAccount();
            if (account) {
                await saveLaunchSetting(account, 'launchProxy', proxy.address);
                renderProxySelect(knownProxies, proxy.address);
                renderProxyList(knownProxies, proxy.address);
            } else {
                await saveProxies(({ proxies: current }) => ({ proxies: current, selected: proxy.address }));
            }
            focusProxyRow(index, '.proxy-row-name');
        });

        const removeButton = document.createElement('button');
        removeButton.type = 'button';
        removeButton.className = 'proxy-row-remove';
        removeButton.title = 'Remove this proxy';
        removeButton.setAttribute('aria-label', `Remove ${proxyLabel(proxy)}`);
        removeButton.textContent = '✕';
        removeButton.addEventListener('click', async () => {
            const users = proxyUsers(proxy.address);
            if (users.length > 0) {
                const plural = users.length > 1;
                const confirmed = await window.electron.showConfirmationDialog(
                    `Remove ${proxyLabel(proxy)}?`,
                    `It is the proxy of ${accountNames(users)}. Play will ask before starting ${plural ? 'those accounts' : 'that account'}, and the web dashboard will not start ${plural ? 'them' : 'it'} until you pick another proxy.`,
                    'Remove proxy',
                    'Cancel',
                    'Remove',
                    { defaultId: 0, cancelId: 0, confirmIndex: 1 }
                );
                if (confirmed !== true) return;
            }
            await saveProxies(({ proxies: current, selected: currentSelected }) => ({
                proxies: current.filter((entry) => entry.address !== proxy.address),
                selected: currentSelected === proxy.address ? '' : currentSelected
            }));
            focusProxyRow(index, '.proxy-row-remove');
        });

        nameInput.addEventListener('change', async () => {
            const name = nameInput.value.trim();
            nameInput.value = name;
            removeButton.setAttribute('aria-label', `Remove ${proxyLabel({ ...proxy, name })}`);
            await saveProxies(
                ({ proxies: current, selected: currentSelected }) => ({
                    proxies: current.map((entry) => (entry.address === proxy.address ? { ...entry, name } : entry)),
                    selected: currentSelected
                }),
                { renderList: false }
            );
        });
        nameInput.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') nameInput.dispatchEvent(new Event('change'));
        });

        if (proxy.planId) {
            removeButton.disabled = true;
            removeButton.title = 'From your Microbot account. It goes away when you no longer have it.';
        }
        row.append(details, useButton, removeButton);
        list.appendChild(row);
    });
}

async function addProxiesFromText(text) {
    const lines = text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== '');
    const invalid = [];
    let added = 0;
    let duplicates = 0;
    let updated = 0;
    const rented = [];
    await saveProxies(({ proxies, selected }) => {
        const wasEmpty = proxies.length === 0;
        let current = selected;
        for (const line of lines) {
            const proxy = parseProxyLine(line);
            const key = proxy && rentalKey(proxy.address);
            if (key) rented.push(proxy.address);
            const old = key ? proxies.filter((entry) => entry.address !== proxy.address && rentalKey(entry.address) === key) : [];
            if (!proxy) {
                invalid.push(line);
            } else if (old.length > 0) {
                const name = proxy.name || old.find((entry) => entry.name)?.name || '';
                const index = proxies.indexOf(old[0]);
                if (rentalKey(current) === key) current = proxy.address;
                proxies[index] = { name, address: proxy.address };
                proxies = proxies.filter((entry, position) => position === index || rentalKey(entry.address) !== key);
                updated++;
            } else if (proxies.some((entry) => entry.address === proxy.address)) {
                duplicates++;
            } else {
                proxies.push(proxy);
                added++;
            }
        }
        const nextSelected = wasEmpty && current === '' && proxies.length > 0 ? proxies[0].address : current;
        return { proxies, selected: nextSelected };
    });
    let charactersFailed = false;
    if (rented.length > 0 && window.electron.updateRentedProxies) {
        try {
            charactersFailed = (await window.electron.updateRentedProxies(rented))?.ok === false;
        } catch (error) {
            charactersFailed = true;
        }
    }
    return { added, updated, duplicates, invalid, charactersFailed };
}

function describeAddResult({ added, updated, duplicates, invalid, charactersFailed }) {
    const parts = [];
    if (added > 0) parts.push(`Added ${added} ${added === 1 ? 'proxy' : 'proxies'}.`);
    if (updated > 0) {
        parts.push(`Updated the password of ${updated} ${updated === 1 ? 'proxy' : 'proxies'}. Restart clients that use ${updated === 1 ? 'it' : 'them'}.`);
    }
    if (charactersFailed) parts.push("Some saved characters couldn't be updated. Paste the proxy again to retry.");
    if (duplicates > 0) parts.push(`${duplicates} already saved.`);
    if (invalid.length > 0) {
        parts.push(
            `${invalid.length} ${invalid.length === 1 ? 'line was' : 'lines were'} not added and left in the box. ${INVALID_PROXY_HELP}`
        );
    }
    return parts.join(' ');
}
function setupProxyManager() {
    const modal = document.getElementById('proxy-manager-modal');
    const openButton = document.getElementById('manage-proxies');
    const closeButton = document.getElementById('proxy-manager-close');
    const form = document.getElementById('proxy-add-form');
    const input = document.getElementById('proxy-add-input');
    const message = document.getElementById('proxy-add-error');
    if (!modal || !openButton || !form || !input) return;

    const close = () => {
        modal.classList.add('auth-hidden');
        document.removeEventListener('keydown', closeOnEscape);
        openButton.focus();
    };
    const closeOnEscape = (event) => {
        if (event.key === 'Escape') close();
    };

    openButton.addEventListener('click', async () => {
        await syncFromMicrobot();
        await withProperties((properties) =>
            renderProxyList(readSavedProxies(properties), document.getElementById('proxy-ip')?.value || '')
        );
        if (message) {
            message.textContent = '';
            message.classList.remove('success');
        }
        modal.classList.remove('auth-hidden');
        document.addEventListener('keydown', closeOnEscape);
        input.focus();
    });
    closeButton?.addEventListener('click', close);
    modal.addEventListener('click', (event) => {
        if (event.target === modal) close();
    });
    input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) form.requestSubmit();
    });
    form.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (input.value.trim() === '') {
            if (message) {
                message.textContent = 'Paste or type a proxy first.';
                message.classList.remove('success');
            }
            input.focus();
            return;
        }
        const result = await addProxiesFromText(input.value);
        input.value = result.invalid.join('\n');
        if (message) {
            message.textContent = describeAddResult(result);
            message.classList.toggle('success', result.invalid.length === 0 && !result.charactersFailed);
        }
        input.focus();
    });
}

async function setupProxyInput() {
    const proxySelect = document.getElementById('proxy-ip');
    if (!proxySelect) {
        return;
    }

    await withProperties(async (properties) => {
        hideProxyLoginInfo = properties[HIDE_PROXY_LOGIN_INFO] === true;
        const proxies = readSavedProxies(properties);
        const savedProxy = typeof properties['proxyip'] === 'string' ? properties['proxyip'].trim() : '';
        if (savedProxy !== '' && !proxies.some((proxy) => proxy.address === savedProxy)) {
            proxies.push({ name: '', address: savedProxy });
            properties[PROXIES_KEY] = proxies;
            await window.electron.writeProperties(properties);
        }
        renderProxySelect(proxies, savedProxy);
    });

    proxySelect.addEventListener('change', async (event) => {
        const value = event.target.value;
        const account = selectedJagexAccount();
        if (account) {
            // renderProxySelect shows the account's saved proxy, which stays the old one when saving failed
            await saveLaunchSetting(account, 'launchProxy', value || DIRECT_PROXY);
            renderProxySelect(knownProxies, value);
        } else {
            await saveProxies(({ proxies }) => ({ proxies, selected: value }));
        }
        await maybeShowProxyLoginInfo();
    });

    setupProxyManager();
}

function sanitizeRamPreference(value) {
    if (!value || typeof value !== 'string') {
        return DEFAULT_CLIENT_RAM;
    }

    const normalized = value.trim().toLowerCase();
    if (normalized === '') {
        return DEFAULT_CLIENT_RAM;
    }

    const match = normalized.match(/^(\d+(?:\.\d+)?)([mg])$/);
    if (!match) {
        return DEFAULT_CLIENT_RAM;
    }

    const amount = match[1];
    const unit = match[2];
    return `${amount}${unit}`;
}

function ensureRamOption(selectElement, value) {
    if (!selectElement) {
        return;
    }

    const options = Array.from(selectElement.options || []);
    if (!options.some((option) => option.value === value)) {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = formatRamLabel(value);
        option.dataset.custom = 'true';
        selectElement.appendChild(option);
    }

    selectElement.value = value;
}

function formatRamLabel(value) {
    if (typeof value !== 'string') {
        return value;
    }

    const match = value.match(/^(\d+(?:\.\d+)?)([mg])$/i);
    if (!match) {
        return value;
    }

    const [, amount, unit] = match;
    const unitLabel = unit.toLowerCase() === 'g' ? 'GB' : 'MB';
    return `${amount} ${unitLabel}`;
}
