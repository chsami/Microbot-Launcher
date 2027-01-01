const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electron', {
    closeLauncher: () => ipcRenderer.invoke('close-launcher'),
    theme: {
        read: () => ipcRenderer.invoke('theme:read'),
        write: (value) => ipcRenderer.invoke('theme:write', value)
    },
    themes: {
        list: (only) => ipcRenderer.invoke('themes:list', only),
        save: (theme, id) => ipcRenderer.invoke('themes:save', theme, id),
        remove: (id) => ipcRenderer.invoke('themes:delete', id),
        images: () => ipcRenderer.invoke('themes:images'),
        image: (name) => ipcRenderer.invoke('themes:image', name),
        exportFile: (id) => ipcRenderer.invoke('themes:export', id),
        openFolder: () => ipcRenderer.invoke('themes:open-folder'),
        openGuide: () => ipcRenderer.invoke('themes:open-guide')
    },
    minimizeWindow: () => ipcRenderer.invoke('minimize-window'),
    maximizeWindow: () => ipcRenderer.invoke('maximize-window'),
    startAuthFlow: (proxy) => ipcRenderer.invoke('start-auth-flow', proxy),
    cancelAuthFlow: () => ipcRenderer.invoke('cancel-auth-flow'),
    downloadMicrobotLauncher: () =>
        ipcRenderer.invoke('download-microbot-launcher'),
    downloadClient: (version) => ipcRenderer.invoke('download-client', version),
    prepareNightly: () => ipcRenderer.invoke('prepare-nightly'),
    nightlyStatus: (checkRemote) => ipcRenderer.invoke('nightly-status', checkRemote),
    readProperties: () => ipcRenderer.invoke('read-properties'),
    writeProperties: (data) => ipcRenderer.invoke('write-properties', data),
    planProxies: {
        list: () => ipcRenderer.invoke('plan-proxies:list'),
        merge: (payload) => ipcRenderer.invoke('plan-proxies:merge', payload)
    },
    syncOrderedAccounts: () => ipcRenderer.invoke('ordered-accounts:sync'),
    accountCreation: {
        state: () => ipcRenderer.invoke('account-creation:state'),
        create: (request) => ipcRenderer.invoke('account-creation:create', request),
        cancel: (id) => ipcRenderer.invoke('account-creation:cancel', id),
        details: () => ipcRenderer.invoke('account-creation:details'),
        name: () => ipcRenderer.invoke('account-creation:name'),
        code: (request) => ipcRenderer.invoke('account-creation:code', request),
        signUp: (proxy) => ipcRenderer.invoke('start-sign-up', proxy),
        signIn: () => ipcRenderer.invoke('sign-in-after-sign-up')
    },
    updateRentedProxies: (addresses) => ipcRenderer.invoke('rented-proxies:update', addresses),
    fetchLauncherVersion: () => ipcRenderer.invoke('fetch-launcher-version'), //jagex launcher
    fetchClientVersion: () => ipcRenderer.invoke('fetch-client-version'),
    openLauncher: () => ipcRenderer.invoke('open-launcher'),
    openClient: (version, proxy, account, ramPreference, hwidSpoof) =>
        ipcRenderer.invoke(
            'open-client',
            version,
            proxy,
            account,
            ramPreference,
            hwidSpoof
        ),
    readAccounts: () => ipcRenderer.invoke('read-accounts'),
    deleteAccount: (accountId) =>
        ipcRenderer.invoke('delete-account', accountId),
    removeAccounts: () => ipcRenderer.invoke('remove-accounts'),
    setProfileJagexAccount: (account, profile) =>
        ipcRenderer.invoke('set-profile-jagex', account, profile),
    setLaunchSettingJagexAccount: (account, key, value) =>
        ipcRenderer.invoke('set-launch-setting-jagex', account, key, value),
    setHwidSpoofJagexAccount: (account, enabled) =>
        ipcRenderer.invoke('set-hwid-spoof-jagex', account, enabled),
    completeAccountSetups: (defaults) => ipcRenderer.invoke('complete-account-setups', defaults),
    clientExists: (version) => ipcRenderer.invoke('client-exists', version),
    launcherExists: () => ipcRenderer.invoke('launcher-exists'),
    overwriteCredentialProperties: (character) =>
        ipcRenderer.invoke('overwrite-credential-properties', character),
    checkFileChange: () => ipcRenderer.invoke('check-file-change'),
    listJars: () => ipcRenderer.invoke('list-jars'),
    listClientJars: (latestVersion) =>
        ipcRenderer.invoke('list-client-jars', latestVersion),
    loadCustomClientJar: () => ipcRenderer.invoke('load-custom-client-jar'),
    removeCustomClientJar: (version) =>
        ipcRenderer.invoke('remove-custom-client-jar', version),
    listProfiles: () => ipcRenderer.invoke('list-profiles'),
    listProfileDetails: () => ipcRenderer.invoke('list-profile-details'),
    createProfile: (name) => ipcRenderer.invoke('create-profile', name),
    renameProfile: (from, to) => ipcRenderer.invoke('rename-profile', from, to),
    deleteProfile: (name) => ipcRenderer.invoke('delete-profile', name),
    launcherVersion: () => ipcRenderer.invoke('launcher-version'),
    logError: (message) => ipcRenderer.invoke('log-error', message),
    errorAlert: (options) => ipcRenderer.invoke('error-alert', options),
    showConfirmationDialog: (
        message,
        detail,
        title,
        yesButton,
        noButton,
        options
    ) =>
        ipcRenderer.invoke(
            'show-confirmation-dialog',
            message,
            detail,
            title,
            yesButton,
            noButton,
            options
        ),
    openLocation: (locationKey) =>
        ipcRenderer.invoke('open-location', locationKey),
    openHelpLink: (linkKey) => ipcRenderer.invoke('open-help-link', linkKey),
    cleanUnusedClients: (latestVersion) =>
        ipcRenderer.invoke('cleanup-unused-clients-jar', latestVersion),
    updateClientJarTTL: (version) =>
        ipcRenderer.invoke('update-client-jar-ttl', version),
    refreshAccounts: (proxy) => ipcRenderer.invoke('refresh-accounts', proxy),
    auth: {
        signup: (credentials) => ipcRenderer.invoke('auth:signup', credentials),
        signin: (credentials) => ipcRenderer.invoke('auth:signin', credentials),
        browserSignin: () => ipcRenderer.invoke('auth:browser-signin'),
        cancelBrowserSignin: () => ipcRenderer.invoke('auth:browser-signin-cancel'),
        browserSigninLink: () => ipcRenderer.invoke('auth:browser-signin-link'),
        signout: () => ipcRenderer.invoke('auth:signout'),
        changePassword: (payload) =>
            ipcRenderer.invoke('auth:changepw', payload),
        resendVerification: (payload) =>
            ipcRenderer.invoke('auth:resend-verification', payload),
        requestPasswordReset: (payload) =>
            ipcRenderer.invoke('auth:request-password-reset', payload),
        status: () => ipcRenderer.invoke('auth:status')
    },
    dashboard: {
        open: () => ipcRenderer.invoke('dashboard:open')
    },
    background: {
        status: () => ipcRenderer.invoke('background:status'),
        setEnabled: (enabled) => ipcRenderer.invoke('background:set-enabled', enabled)
    },
    remoteStart: {
        status: () => ipcRenderer.invoke('remote-start:status'),
        setEnabled: (enabled) => ipcRenderer.invoke('remote-start:set-enabled', enabled),
        offer: () => ipcRenderer.invoke('remote-start:offer'),
        offerAnswered: () => ipcRenderer.invoke('remote-start:offer-answered')
    },
    alerts: {
        accountStatus: (accountIds) => ipcRenderer.invoke('alerts:accounts', accountIds),
        setAccountEnabled: (accountId, enabled) =>
            ipcRenderer.invoke('alerts:set-account-enabled', accountId, enabled)
    },
    runeliteLoader: {
        state: () => ipcRenderer.invoke('runelite-loader:state'),
        install: () => ipcRenderer.invoke('runelite-loader:install'),
        remove: () => ipcRenderer.invoke('runelite-loader:remove'),
        setMode: (mode) => ipcRenderer.invoke('runelite-loader:set-mode', mode),
        open: () => ipcRenderer.invoke('runelite-loader:open'),
        find: () => ipcRenderer.invoke('runelite-loader:find'),
        characters: () => ipcRenderer.invoke('runelite-loader:characters'),
        setCharacter: (accountId) => ipcRenderer.invoke('runelite-loader:set-character', accountId),
        linkProxy: (accountId, proxyId) => ipcRenderer.invoke('runelite-loader:link-proxy', accountId, proxyId),
        login: (accountId) => ipcRenderer.invoke('runelite-loader:login', accountId),
        removeCharacter: (accountId) => ipcRenderer.invoke('runelite-loader:remove-character', accountId),
        removeCharacters: () => ipcRenderer.invoke('runelite-loader:remove-characters'),
        accountType: (accountId) => ipcRenderer.invoke('runelite-loader:account-type', accountId),
        setAccountType: (accountId, choice) => ipcRenderer.invoke('runelite-loader:set-account-type', accountId, choice),
        memory: (accountId) => ipcRenderer.invoke('runelite-loader:memory', accountId),
        saveMemory: (accountId, text, version) => ipcRenderer.invoke('runelite-loader:save-memory', accountId, text, version),
        showMemory: (accountId) => ipcRenderer.invoke('runelite-loader:show-memory', accountId),
        onLaunchStatus: (func) => ipcRenderer.on('runelite-loader:launch-status', (event, data) => func(data)),
        onStartProblem: (func) => ipcRenderer.on('runelite-loader:start-problem', (event, data) => func(data)),
        onProgress: (func) => ipcRenderer.on('runelite-loader:progress', (event, data) => func(data))
    },
    mouseRecorder: {
        state: () => ipcRenderer.invoke('mouse-recorder:state'),
        start: (options) => ipcRenderer.invoke('mouse-recorder:start', options),
        stop: () => ipcRenderer.invoke('mouse-recorder:stop'),
        showOverlay: () => ipcRenderer.invoke('mouse-recorder:show-overlay'),
        save: (choice) => ipcRenderer.invoke('mouse-recorder:save', choice),
        discard: () => ipcRenderer.invoke('mouse-recorder:discard'),
        rename: (choice) => ipcRenderer.invoke('mouse-recorder:rename', choice),
        remove: (choice) => ipcRenderer.invoke('mouse-recorder:remove', choice),
        onStatus: (func) => ipcRenderer.on('mouse-recorder:status', (event, data) => func(data)),
        onOpen: (func) => ipcRenderer.on('mouse-recorder:open', () => func())
    },
    sessionRecorder: {
        state: () => ipcRenderer.invoke('session-recorder:state'),
        setOn: (on) => ipcRenderer.invoke('session-recorder:set-on', on),
        open: () => ipcRenderer.invoke('session-recorder:open'),
        onStatus: (func) => ipcRenderer.on('session-recorder:status', (event, data) => func(data))
    },
    ipcRenderer: {
        send: (channel, data) => ipcRenderer.send(channel, data),
        receive: (channel, func) =>
            ipcRenderer.on(channel, (event, ...args) => func(event, ...args)),
        invoke: (channel, data) => ipcRenderer.invoke(channel, data)
    }
});
