document.addEventListener("DOMContentLoaded", () => {

    const $ = id => document.getElementById(id);

    // Keep the legacy storage namespace so local task metadata and push device IDs survive.
    const SERVERLESS = !["localhost", "127.0.0.1"].includes(window.location.hostname);
    const API = SERVERLESS ? "https://campushub-backend-r6so.onrender.com/api" : "http://localhost:8080/api";

    const sidebar = $("sidebar");
    const menuToggle = $("menuToggle");
    const sidebarClose = $("sidebarClose");
    const sidebarOverlay = $("sidebarOverlay");

    const taskForm = $("taskForm");
    const taskInput = $("taskInput");
    const taskPriority = $("taskPriority");
    const taskList = $("taskList");
    const taskSearch = $("taskSearch");
    const taskFilter = $("taskFilter");
    const taskPriorityFilter = $("taskPriorityFilter");
    const taskCategory = $("taskCategory");
    const taskCategoryChoice = $("taskCategoryChoice");
    const taskEditCategoryChoice = $("taskEditCategoryChoice");
    const presetTaskCategories = ["Assignments", "DSA", "Java", "DBMS", "Revision", "Personal"];
    const taskDueDate = $("taskDueDate");
    const taskCategoryFilter = $("taskCategoryFilter");
    const taskDueFilter = $("taskDueFilter");
    const taskSort = $("taskSort");
    const taskEditDialog = $("taskEditDialog");
    let editingTaskId = null;
    let taskLayout = "list";
    const taskStatuses = ["todo", "in-progress", "completed"];
    const taskStatusLabels = { todo: "To do", "in-progress": "In progress", completed: "Completed" };

    const studyForm = $("studyForm");
    const sessionList = $("sessionList");

    const notesArea = $("notesArea");
    const saveMessage = $("saveMessage");

    const exportDataBtn = $("exportDataBtn");
    const importDataBtn = $("importDataBtn");
    const importFileInput = $("importFileInput");
    const clearDataBtn = $("clearDataBtn");
    const backupMessage = $("backupMessage");

    let tasks = [];
    let sessions = [];

    // =========================================
    // AUTHENTICATION
    // =========================================

    const workspace = $("workspace");
    const authScreen = $("authScreen");
    const loginForm = $("loginForm");
    const registerForm = $("registerForm");
    const otpForm = $("otpForm");
    const forgotForm = $("forgotForm");
    const resetForm = $("resetForm");
    let resetEmail = "";
    const otpCode = $("otpCode");
    const resendOtpBtn = $("resendOtpBtn");
    let pendingOtpEmail = "";
    let otpExpiresAt = 0;
    let otpResendAt = 0;
    let otpTimer = null;
    let otpAttemptsBlocked = false;
    const authMessage = $("authMessage");

    let currentUser = null;
    let token = null;
    let sessionTimer = null;
    let authBusy = false;
    let authSlowTimer = null;
    let backendCheck = null;
    let backendReadyAt = 0;
    let backendState = "checking";
    const backendStatus = $("backendStatus");
    const backendRetry = $("backendRetry");
    const BACKEND_WARMUP_MS = SERVERLESS ? 25000 : 240000;
    const BACKEND_READY_CACHE_MS = 15000;
    let operationTimer = null;
    let ending = false;
    let mutationBusy = false;
    let notesTimer = null;
    let lastSavedNote = "";
    let noteQueue = Promise.resolve(true);

    const pendingRequests = new Set();
    const SESSION_KEY = "campushub_session_v2:" + API;
    const EXPIRY_MESSAGE = "Your session expired. Please sign in again. Unsaved changes may have been lost.";

    // Store only the signed access token and profile, never the password.
    // sessionStorage survives refresh in this tab; explicit logout removes it.
    function jwtExpiry(accessToken) {
        try {
            const parts = accessToken.split(".");
            if (parts.length !== 3) return 0;
            const payload = JSON.parse(atob(parts[1].replace(/-/g, "+").replace(/_/g, "/")));
            return Number.isFinite(payload.exp) ? payload.exp * 1000 : 0;
        } catch {
            return 0;
        }
    }

    function clearStoredSession() {
        try { sessionStorage.removeItem(SESSION_KEY); } catch {}
    }

    function storeSession() {
        try {
            sessionStorage.setItem(SESSION_KEY, JSON.stringify({ token, user: currentUser }));
        } catch {
            // Some browser privacy settings block storage. Login still works.
        }
    }

    function readStoredSession() {
        try {
            const saved = JSON.parse(sessionStorage.getItem(SESSION_KEY) || "null");
            if (!saved) return null;
            if (typeof saved.token !== "string" || !saved.user ||
                saved.user.id == null || typeof saved.user.name !== "string" ||
                typeof saved.user.email !== "string" || jwtExpiry(saved.token) <= Date.now()) {
                clearStoredSession();
                return null;
            }
            return saved;
        } catch {
            clearStoredSession();
            return null;
        }
    }

    function showWorkspace() {
        if (!token || !currentUser || ending) return;
        const expiry = jwtExpiry(token);
        if (expiry && expiry <= Date.now()) {
            endSession(EXPIRY_MESSAGE);
            return;
        }
        $("welcomeName").textContent = "Welcome back, " + currentUser.name + "!";
        $("profileName").textContent = currentUser.name;
        $("profileEmail").textContent = currentUser.email;
        $("profileAvatar").textContent = currentUser.name.trim().charAt(0).toUpperCase() || "S";
        loginForm.reset();
        registerForm.reset();
        clearOtpState();
        authScreen.hidden = true;
        workspace.hidden = false;
        workspace.inert = false;
        loadFocusState();
        startNotificationReminders();
        navigateTo(routeFromHash(), false);
        updateNoteWordCount();
        clearTimeout(sessionTimer);
        // Do not extend the JWT lifetime when restoring after refresh.
        sessionTimer = setTimeout(() => endSession(EXPIRY_MESSAGE),
            Math.min(2147483647, expiry ? Math.max(0, expiry - Date.now()) : 3600000));
    }

    async function restoreSession() {
        const saved = readStoredSession();
        if (!saved) return;
        setAuthBusy(true, "Restoring your workspace…");
        setAuthMessage("Checking your saved session and loading your study data.");
        token = saved.token;
        currentUser = saved.user;
        try {
            // The server still validates the token for every protected request.
            await ensureBackendReady();
            await loadApplicationData();
            if (!ending) showWorkspace();
        } catch (error) {
            if (ending) return;
            token = null;
            currentUser = null;
            tasks = [];
            sessions = [];
            notesArea.value = "";
            lastSavedNote = "";
            setAuthMessage("Could not restore your workspace. Refresh to retry, or sign in again.", true);
        } finally {
            setAuthBusy(false);
        }
    }

    function setAuthMessage(message, error = false) {
        authMessage.textContent = message;
        authMessage.classList.toggle("auth-error", error);
    }

    function showAuthForm(register = false) {

        clearOtpState();
        forgotForm.reset();
        resetForm.reset();
        forgotForm.hidden = true;
        resetForm.hidden = true;
        resetEmail = "";
        loginForm.hidden = register;
        registerForm.hidden = !register;

        $("authHeading").textContent = register
            ? "Create your account"
            : "Welcome back";

        $("authDescription").textContent = register
            ? "Create an account to keep your study data private."
            : "Sign in to your personal study workspace.";

        setPasswordVisibility("loginPassword", "loginPasswordToggle", false);
        setPasswordVisibility("registerPassword", "registerPasswordToggle", false);
        setAuthMessage("");
    }

    function clearOtpState() {
        clearInterval(otpTimer);
        otpTimer = null;
        pendingOtpEmail = "";
        otpExpiresAt = 0;
        otpResendAt = 0;
        otpAttemptsBlocked = false;
        otpForm.reset();
        otpForm.hidden = true;
        $("otpEmail").textContent = "";
    }

    function updateOtpCountdown() {
        if (otpForm.hidden || !pendingOtpEmail) return;

        const remaining = Math.max(0, Math.ceil((otpExpiresAt - Date.now()) / 1000));
        const cooldown = Math.max(0, Math.ceil((otpResendAt - Date.now()) / 1000));
        const time = String(Math.floor(remaining / 60)).padStart(2, "0") +
            ":" + String(remaining % 60).padStart(2, "0");

        $("otpExpiry").textContent = otpAttemptsBlocked
            ? "Request a new code to continue."
            : remaining > 0 ? "Code expires in " + time : "Code expired. Request a new code.";
        $("otpExpiry").classList.toggle("otp-expired", otpAttemptsBlocked || remaining === 0);
        $("verifyOtpBtn").disabled = authBusy || remaining === 0 ||
            otpAttemptsBlocked || !/^[0-9]{6}$/.test(otpCode.value);
        otpCode.disabled = authBusy || remaining === 0 || otpAttemptsBlocked;
        resendOtpBtn.disabled = authBusy || cooldown > 0;
        resendOtpBtn.textContent = cooldown > 0 ? "Resend code (" + cooldown + "s)" : "Resend code";
    }

    function startOtpCountdown(data) {
        // Server response uses seconds. Deadlines remain correct if a tab sleeps.
        const expiry = Number(data.expiresIn);
        const cooldown = Number(data.resendAfter);
        const now = Date.now();
        otpExpiresAt = now + (Number.isFinite(expiry) && expiry > 0 ? expiry : 300) * 1000;
        otpResendAt = now + (Number.isFinite(cooldown) && cooldown >= 0 ? cooldown : 60) * 1000;
        otpAttemptsBlocked = false;
        clearInterval(otpTimer);
        otpTimer = setInterval(updateOtpCountdown, 250);
        updateOtpCountdown();
    }

    function showOtpForm(email, data) {
        clearOtpState();
        pendingOtpEmail = email;
        loginForm.hidden = true;
        registerForm.hidden = true;
        otpForm.hidden = false;
        $("authHeading").textContent = "Verify your email";
        $("authDescription").textContent = "Enter the code to finish creating your CampusHub account.";
        $("otpEmail").textContent = email;
        startOtpCountdown(data);
    }

    function setPasswordVisibility(inputId, toggleId, visible) {
        $(inputId).type = visible ? "text" : "password";
        $(toggleId).textContent = visible ? "Hide" : "Show";
        $(toggleId).setAttribute("aria-pressed", String(visible));
    }

    for (const [field, button] of [
        ["loginPassword", "loginPasswordToggle"],
        ["registerPassword", "registerPasswordToggle"]
    ]) {
        $(button).addEventListener("click", () => {
            if (!authBusy) setPasswordVisibility(field, button, $(field).type === "password");
        });
    }

    function setAuthBusy(busy, title = "Connecting to CampusHub…") {
        authBusy = busy;
        authScreen.querySelectorAll("input, button").forEach(el => {
            el.disabled = busy;
        });
        authScreen.classList.toggle("is-auth-loading", busy);
        $("authLoading").hidden = !busy;
        $("slowConnectionHint").hidden = true;
        clearTimeout(authSlowTimer);
        if (busy) {
            setPasswordVisibility("loginPassword", "loginPasswordToggle", false);
            setPasswordVisibility("registerPassword", "registerPasswordToggle", false);
            $("authLoadingTitle").textContent = title;
            authSlowTimer = setTimeout(() => {
                if (authBusy && !ending) $("slowConnectionHint").hidden = false;
            }, 10000);
        }
        updateOtpCountdown();
        renderBackendStatus();
    }

    // Only show a workspace loading indicator for non-instant mutations.
    // The existing serialization of writes and logout is unchanged.
    function setWorkspaceBusy(busy, message = "Saving changes…") {
        clearTimeout(operationTimer);
        $("operationStatus").hidden = true;
        workspace.setAttribute("aria-busy", String(busy));
        if (busy) {
            workspace.inert = true;
            $("operationText").textContent = message;
            operationTimer = setTimeout(() => {
                if (!ending && mutationBusy && !workspace.hidden) {
                    $("operationStatus").hidden = false;
                }
            }, 250);
        } else if (token && !ending && !workspace.hidden) {
            workspace.inert = false;
        }
    }

    function endSession(message = "") {

        if (ending) return;

        ending = true;
        clearFocusMemory();
        clearCalendarMemory();
        stopNotificationReminders();
        setWorkspaceBusy(false);
        clearTimeout(authSlowTimer);
        clearStoredSession();

        token = null;
        currentUser = null;

        clearTimeout(sessionTimer);
        clearTimeout(notesTimer);

        pendingRequests.forEach(controller => controller.abort());

        workspace.hidden = true;
        workspace.inert = true;

        tasks = [];
        sessions = [];

        notesArea.value = "";
        clearTimeout(libraryTimer);
        noteLibrary = [];
        libraryLoaded = false;
        activeLibraryNoteId = null;
        selectedLibraryNoteIds.clear();
        $("libraryNoteList").replaceChildren();
        $("libraryNoteTitle").value = "";
        $("libraryNoteContent").value = "";

        taskList.replaceChildren();
        sessionList.replaceChildren();

        $("toastContainer").replaceChildren();

        try {
            sessionStorage.setItem(
                "campushub_auth_notice",
                message
            );
        } catch {}

        location.reload();
    }

    // =========================================
    // AUTHENTICATED API REQUESTS
    // =========================================

    // One bounded, shared readiness check. No permanent keep-alive and no
    // replay of authentication POSTs. A fresh check is made after idle time.
    function renderBackendStatus() {
        const labels = {
            checking: ["Connecting to CampusHub…", SERVERLESS ? "Checking the serverless connection. You can enter your details now." : "Waiting for the local backend to become ready."],
            ready: ["Server ready", "The connection check succeeded. You can sign in now."],
            unavailable: ["Server not ready yet", "The server is taking longer than expected. Select Retry connection to check again."],
            configuration: ["Server connection unavailable", "The health endpoint could not be reached. Check the backend configuration."]
        };
        const [title, detail] = labels[backendState];
        backendStatus.dataset.state = backendState;
        $("backendStatusTitle").textContent = title;
        $("backendStatusDetail").textContent = detail;
        backendRetry.hidden = backendState !== "unavailable" && backendState !== "configuration";
        backendRetry.disabled = authBusy;
        backendStatus.hidden = authBusy || authScreen.hidden;
    }

    function apiEndpoint(endpoint) {
        if (!SERVERLESS) return API + endpoint;
        const [path, query = ""] = endpoint.split("?", 2);
        const params = new URLSearchParams(query);
        params.set("route", path);
        return "/api/candidate?" + params.toString();
    }

    function setBackendState(state) {
        if (backendState === state) return;
        backendState = state;
        renderBackendStatus();
    }

    function backendUnavailable(message, configuration = false) {
        const error = new Error(message);
        error.backendNotReady = true;
        error.backendConfiguration = configuration;
        return error;
    }

    async function probeBackend(signal) {
        const deadline = Date.now() + BACKEND_WARMUP_MS;
        while (!signal.aborted && Date.now() < deadline) {
            const probe = new AbortController();
            const abort = () => probe.abort();
            signal.addEventListener("abort", abort, { once: true });
            const timeout = setTimeout(abort, Math.min(15000, Math.max(1, deadline - Date.now())));
            try {
                const response = await fetch(apiEndpoint("/health"), {
                    cache: "no-store",
                    credentials: "omit",
                    headers: { Accept: "application/json" },
                    signal: probe.signal
                });
                // A Render loading page can be HTML with status 200;
                // do not confuse it with the application's health JSON.
                if (response.ok && (response.headers.get("content-type") || "").includes("application/json")) {
                    const data = await response.json();
                    if (data?.status === "UP") return;
                }
                if ([401, 403, 404].includes(response.status)) {
                    throw backendUnavailable("Backend health endpoint unavailable.", true);
                }
            } catch (error) {
                if (error.backendConfiguration) throw error;
                if (signal.aborted) throw new DOMException("Request aborted", "AbortError");
            } finally {
                clearTimeout(timeout);
                signal.removeEventListener("abort", abort);
            }
            const delay = Math.min(4000, Math.max(0, deadline - Date.now()));
            if (!signal.aborted && delay) await new Promise(resolve => setTimeout(resolve, delay));
        }
        if (signal.aborted) throw new DOMException("Request aborted", "AbortError");
        throw backendUnavailable("The connection is temporarily unavailable. Please retry.");
    }

    function ensureBackendReady(force = false) {
        if (backendCheck) return backendCheck;
        if (!force && backendReadyAt && Date.now() - backendReadyAt < BACKEND_READY_CACHE_MS) return Promise.resolve();

        backendReadyAt = 0;
        setBackendState("checking");
        const controller = new AbortController();
        pendingRequests.add(controller);
        backendCheck = probeBackend(controller.signal)
            .then(() => {
                backendReadyAt = Date.now();
                setBackendState("ready");
            })
            .catch(error => {
                setBackendState(error.backendConfiguration ? "configuration" : "unavailable");
                throw error;
            })
            .finally(() => {
                pendingRequests.delete(controller);
                backendCheck = null;
            });
        return backendCheck;
    }

    backendRetry.addEventListener("click", () => {
        if (!authBusy) ensureBackendReady(true).catch(() => {});
    });

    async function request(
        endpoint,
        method = "GET",
        body = null,
        authenticated = true
    ) {

        const requestToken = token;
        const readinessGated = !authenticated && method === "POST" && endpoint.startsWith("/auth/");

        if (authenticated && (!requestToken || ending)) {
            throw new Error("Sign in required.");
        }

        const controller = new AbortController();

        pendingRequests.add(controller);

        const timeout = setTimeout(
            () => controller.abort(),
            readinessGated ? BACKEND_WARMUP_MS + 30000 : (SERVERLESS ? 30000 : 180000)
        );

        try {

            // Share the initial readiness check with every authentication
            // action. Send each credential/OTP request at most once.
            if (readinessGated) {
                if (backendState !== "ready" || Date.now() - backendReadyAt >= BACKEND_READY_CACHE_MS) {
                    $("authLoadingTitle").textContent = "Waiting for the server…";
                    setAuthMessage("Checking your connection. Your request will be sent once it is ready.");
                }
                await ensureBackendReady();
                if (controller.signal.aborted) throw new DOMException("Request aborted", "AbortError");
                $("authLoadingTitle").textContent = "Connecting to CampusHub…";
            }

            const headers = {
                Accept: "application/json"
            };

            if (body !== null) {
                headers["Content-Type"] = "application/json";
            }

            if (authenticated) {
                headers.Authorization = "Bearer " + requestToken;
            }

            const response = await fetch(apiEndpoint(endpoint), {

                method,
                headers,
                signal: controller.signal,
                cache: "no-store",

                ...(body !== null
                    ? { body: JSON.stringify(body) }
                    : {})

            });

            if (authenticated &&
                (ending || token !== requestToken)) {

                throw new Error("Session ended.");
            }

            if (authenticated && response.status === 401) {

                endSession(
                    "Your session expired. Please sign in again. Unsaved changes may have been lost."
                );

                throw new Error("Session expired.");
            }

            if (!response.ok) {

                const error = new Error(
                    "Request failed (HTTP " +
                    response.status +
                    ")."
                );

                error.status = response.status;

                throw error;
            }

            if (response.status === 204) {
                return null;
            }

            const data = await response.json();

            if (authenticated &&
                (ending || token !== requestToken)) {

                throw new Error("Session ended.");
            }

            return data;

        } finally {

            clearTimeout(timeout);

            pendingRequests.delete(controller);
        }
    }

    const apiRequest = (
        endpoint,
        method = "GET",
        body = null
    ) => request(endpoint, method, body, true);

    // =========================================
    // CLOUD TASK METADATA + ONE-TIME LEGACY MIGRATION
    // =========================================

    function metadataKey() {
        return "campushub_task_metadata:" + API + ":" + currentUser.id;
    }

    // Old metadata is intentionally read-only in this release. Never clear it
    // before a successful migration or replace it with data from another device.
    function getTaskMetadata() {
        if (!currentUser) return {};
        try {
            const parsed = JSON.parse(localStorage.getItem(metadataKey()) || "{}");
            return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
        } catch { return {}; }
    }

    function taskExtras(record, completed = record.completed) {
        return {
            category: typeof record.category === "string" ? record.category.trim().slice(0, 40) : "",
            dueDate: isValidDate(record.dueDate) ? record.dueDate : "",
            inProgress: !completed && record.inProgress === true
        };
    }

    function taskStatus(task) {
        return task.completed ? "completed" : task.inProgress ? "in-progress" : "todo";
    }

    function taskTimestamp(value) {
        if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T/.test(value)) return null;
        const time = new Date(value);
        return Number.isFinite(time.getTime()) && time.getUTCFullYear() >= 1000 &&
            time.getUTCFullYear() <= 9999 ? time.toISOString() : null;
    }

    function isCloudTask(task) {
        return task && Number.isSafeInteger(task.id) && task.id > 0 &&
            Number.isSafeInteger(task.version) && task.version >= 0 &&
            typeof task.name === "string" && typeof task.completed === "boolean" &&
            typeof task.metadataMigrated === "boolean" &&
            typeof task.category === "string" && (task.dueDate === "" || isValidDate(task.dueDate)) &&
            typeof task.inProgress === "boolean";
    }

    function requireCloudTasks(list) {
        if (!Array.isArray(list) || !list.every(isCloudTask))
            throw new Error("The cloud task API is not ready.");
        return list;
    }

    function legacyDetails(task, local) {
        const record = local[String(task.id)];
        if (task.metadataMigrated || !record || typeof record !== "object") return null;
        const extras = taskExtras(record, task.completed);
        const dates = {
            createdAt: taskTimestamp(record.createdAt),
            completedAt: task.completed ? taskTimestamp(record.completedAt) : null
        };
        if (!extras.category && !extras.dueDate && !extras.inProgress &&
            !dates.createdAt && !dates.completedAt) return null;
        return { id: task.id, ...extras, ...dates };
    }

    async function migrateLegacyTaskMetadata(remote) {
        requireCloudTasks(remote);
        const local = getTaskMetadata();
        const candidates = remote.map(task => legacyDetails(task, local)).filter(Boolean);
        const updated = new Map(remote.map(task => [task.id, task]));

        // Batches keep initial login from needing one HTTP request per old task.
        // The server checks the account and migration marker in a transaction.
        for (let i = 0; i < candidates.length; i += 100) {
            const chunk = candidates.slice(i, i + 100);
            try {
                const responses = requireCloudTasks(await apiRequest("/tasks/metadata/migrate", "PUT", chunk));
                if (responses.length !== chunk.length ||
                    !chunk.every(item => responses.some(response => response.id === item.id && response.metadataMigrated)))
                    throw new Error("Incomplete migration response");
                responses.forEach(task => updated.set(task.id, task));
            } catch (error) {
                if (!token || ending) throw error;
                // A timeout or conflict may mean that a migration already succeeded.
                // Never retry blindly. Keep the original browser copy and use the
                // current cloud revision on the next explicit refresh or sign-in.
                console.error("Task metadata migration pending", error);
                break;
            }
        }
        if (!token || ending) throw new Error("Session ended.");
        return [...updated.values()].map(task => normalizeTask(task, local));
    }

    function normalizeTask(task, local = {}) {
        if (!isCloudTask(task)) throw new Error("Invalid cloud task response.");
        const legacy = legacyDetails(task, local);
        const priority = String(task.priority).toLowerCase();
        return {
            id: task.id,
            name: String(task.name ?? ""),
            completed: Boolean(task.completed),
            priority: ["high", "medium", "low"].includes(priority) ? priority : "medium",
            version: task.version,
            metadataMigrated: task.metadataMigrated,
            localOnly: Boolean(legacy),
            createdAt: taskTimestamp(task.createdAt) || (legacy && legacy.createdAt) || null,
            completedAt: task.completed ? taskTimestamp(task.completedAt) ||
                (legacy && legacy.completedAt) || null : null,
            ...taskExtras(legacy || task, task.completed)
        };
    }

    function updateTaskSyncNotice() {
        const pending = tasks.filter(task => task.localOnly).length;
        const message = pending ?
            pending + (pending === 1 ? " task has" : " tasks have") +
                " older details awaiting cloud sync. Keep this browser's data and use Refresh tasks to retry." :
            "Tasks, categories, deadlines and progress are saved to your account. Older details migrate from this browser when available.";
        for (const id of ["taskStorageNotice", "calendarStorageNotice"]) {
            $(id).textContent = message;
            $(id).classList.toggle("storage-warning", pending > 0);
        }
    }

    function taskWritePayload(task, changes = {}) {
        const next = {...task, ...changes};
        return {
            name: next.name, completed: Boolean(next.completed), priority: next.priority || "medium",
            ...taskExtras(next), version: task.version
        };
    }

    function taskDeleteEndpoint(task) {
        return "/tasks/" + task.id + "?version=" + encodeURIComponent(task.version);
    }

    function taskWriteFailed(error, fallback) {
        console.error(error);
        if (error.status === 409) {
            showToast("This task changed on another device. Refresh tasks and try again.", "error", 6500);
        } else {
            showToast(fallback, "error");
        }
    }

    async function refreshTasksFromCloud() {
        try {
            const remote = await apiRequest("/tasks");
            tasks = await migrateLegacyTaskMetadata(remote);
            updateTaskSyncNotice();
            displayTasks();
            showToast(tasks.some(task => task.localOnly) ?
                "Some older details still need syncing. Your browser copy is kept." : "Tasks refreshed from your account.",
                tasks.some(task => task.localOnly) ? "info" : "success");
        } catch (error) {
            taskWriteFailed(error, "Unable to refresh tasks. Your current view is unchanged.");
        }
    }

    function normalizeSession(session) {

        return {

            id: session.id,
            subject: String(session.subject ?? ""),
            date: String(session.date ?? ""),
            time: String(session.time ?? ""),
            duration: Number(session.duration) || 0,
            completed: Boolean(session.completed)

        };
    }

    // =========================================
    // LOAD ACCOUNT DATA FROM MYSQL
    // =========================================

    async function loadApplicationData() {

        const [
            remoteTasks,
            remoteSessions,
            remoteNotes,
            remoteLibrary,
            taskSyncVersion
        ] = await Promise.all([

            apiRequest("/tasks"),
            apiRequest("/sessions"),
            apiRequest("/notes"),
            apiRequest("/notes/library").catch(() => null),
            apiRequest("/tasks/sync-version")

        ]);

        if (
            taskSyncVersion?.version !== 2 ||
            !Array.isArray(remoteTasks) ||
            !Array.isArray(remoteSessions) ||
            !remoteNotes ||
            (
                remoteNotes.content != null &&
                typeof remoteNotes.content !== "string"
            )
        ) {

            throw new Error(
                "Invalid data received from backend."
            );
        }

        tasks = await migrateLegacyTaskMetadata(remoteTasks);

        sessions = remoteSessions.map(normalizeSession);

        notesArea.value = remoteNotes.content ?? "";

        lastSavedNote = notesArea.value;
        updateNoteWordCount();
        acceptCloudLibrary(remoteLibrary);

        saveMessage.textContent =
            "Your notes are saved automatically to your account.";

        updateTaskSyncNotice();

        displayTasks();

        displaySessions();
    }

    // =========================================
    // LOGIN AND REGISTRATION NAVIGATION
    // =========================================

    $("showRegister").addEventListener(
        "click",
        () => showAuthForm(true)
    );

    $("showLogin").addEventListener(
        "click",
        () => showAuthForm(false)
    );

    // =========================================
    // PASSWORD RECOVERY
    // =========================================

    function showForgot(email = "") {
        showAuthForm(false);
        loginForm.hidden = true;
        forgotForm.hidden = false;
        $("forgotEmail").value = email;
        $("authHeading").textContent = "Forgot password?";
        $("authDescription").textContent = "Request a reset code for your account.";
        $("forgotEmail").focus();
    }

    $("showForgot").addEventListener("click", () => {
        if (!authBusy) showForgot($("loginEmail").value.trim());
    });
    for (const id of ["forgotBack", "resetBack"]) {
        $(id).addEventListener("click", () => {
            if (!authBusy) showAuthForm(false);
        });
    }
    $("resetResend").addEventListener("click", () => {
        if (!authBusy) showForgot(resetEmail);
    });
    forgotForm.addEventListener("submit", async event => {
        event.preventDefault();
        if (authBusy) return;
        const email = $("forgotEmail").value.trim();
        setAuthBusy(true, "Requesting a reset code…");
        try {
            await request("/auth/forgot-password", "POST", {email}, false);
            resetEmail = email;
            forgotForm.hidden = true;
            resetForm.hidden = false;
            $("authHeading").textContent = "Reset your password";
            $("authDescription").textContent = "Enter the code and choose a new password.";
            setAuthMessage("If an account exists and delivery is available, a code will be sent. Check your inbox and spam folder.");
        } catch {
            setAuthMessage("Unable to request a reset code. Try again later.", true);
        } finally {
            setAuthBusy(false);
            if (!resetForm.hidden) $("resetCode").focus();
        }
    });
    resetForm.addEventListener("submit", async event => {
        event.preventDefault();
        if (authBusy || !resetEmail) return;
        const password = $("resetPassword").value;
        if (password !== $("resetConfirm").value || password.length < 8
                || new TextEncoder().encode(password).length > 72) {
            setAuthMessage("Passwords must match, contain at least 8 characters and no more than 72 UTF-8 bytes.", true);
            return;
        }
        const code = $("resetCode").value.trim();
        if (!/^[A-Za-z0-9_-]{32}$/.test(code)) {
            setAuthMessage("Copy the full reset code from the email.", true);
            return;
        }
        const email = resetEmail;
        setAuthBusy(true, "Updating password…");
        try {
            await request("/auth/reset-password", "POST", {email, code, password}, false);
            clearStoredSession();
            showAuthForm(false);
            $("loginEmail").value = email;
            $("loginPassword").value = "";
            setAuthMessage("Password updated. Sign in with your new password.");
        } catch (error) {
            setAuthMessage(error.status === 400 ? "Invalid or expired code. Request another code if needed."
                : "Unable to confirm the password change. Try signing in or request another reset code.", true);
        } finally {
            $("resetPassword").value = "";
            $("resetConfirm").value = "";
            setAuthBusy(false);
        }
    });

    // =========================================
    // USER LOGIN
    // =========================================

    loginForm.addEventListener("submit", async event => {

        event.preventDefault();

        if (authBusy) return;

        setAuthBusy(true, "Signing you in…");

        clearStoredSession();
        setAuthMessage("Connecting to server... The first request may take up to 3 minutes. Please wait.");

        try {

            const user = await request(
                "/auth/login",
                "POST",
                {
                    email: $("loginEmail").value.trim(),
                    password: $("loginPassword").value
                },
                false
            );

            if (
                !user ||
                user.id == null ||
                typeof user.name !== "string" ||
                typeof user.email !== "string" ||
                typeof user.token !== "string" ||
                !user.token
            ) {

                throw new Error("Invalid login response.");
            }

            token = user.token;

            currentUser = {
                id: user.id,
                name: user.name,
                email: user.email
            };

            $("authLoadingTitle").textContent = "Loading your workspace…";
            setAuthMessage("Retrieving your tasks, study sessions and notes.");

            await loadApplicationData();

            if (ending) return;

            storeSession();
            showWorkspace();
            if (!ending) showToast("Signed in successfully.");

        } catch (error) {

            if (ending) return;

            token = null;

            currentUser = null;

            tasks = [];

            sessions = [];

            notesArea.value = "";

            $("loginPassword").value = "";

            setAuthMessage(
                error.status === 401
                    ? "Incorrect email or password."
                    : error.backendConfiguration
                        ? "The backend health endpoint is unavailable. Check the deployment configuration."
                        : error.backendNotReady
                            ? "The server is still waking up. Select Retry connection, then sign in once it is ready."
                            : error.status === 429
                            ? "Too many attempts. Wait before trying again."
                            : "Unable to sign in or load your data. Check that the backend is running and try again.",
                true
            );

        } finally {

            setAuthBusy(false);
        }
    });

    // =========================================
    // USER REGISTRATION
    // =========================================

    registerForm.addEventListener("submit", async event => {

        event.preventDefault();

        if (authBusy) return;

        const name = $("registerName").value.trim();

        const email = $("registerEmail").value.trim();

        const password = $("registerPassword").value;

        if (
            !name ||
            password.length < 8 ||
            new TextEncoder().encode(password).length > 72
        ) {

            setAuthMessage(
                "Enter a name and a password of at least 8 characters and no more than 72 UTF-8 bytes.",
                true
            );

            return;
        }

        setAuthBusy(true, "Sending verification code…");
        setAuthMessage("Check your email after the request completes.");

        try {
            const data = await request(
                "/auth/register",
                "POST",
                { name, email, password },
                false
            );

            if (!data || data.requiresVerification !== true) {
                throw new Error("OTP_API_NOT_READY");
            }

            registerForm.reset();
            showOtpForm(email, data);
            setAuthMessage("Code sent. Check your inbox or spam folder.");
        } catch (error) {
            setAuthMessage(
                error.status === 409 ? "An account with this email already exists."
                    : error.status === 429 ? "A code was requested recently. Wait at least 60 seconds and try registration again."
                    : error.status === 503 ? "Email verification is temporarily unavailable. Please try again later."
                    : error.status === 400 ? "Check your name, email and password, then try again."
                    : error.message === "OTP_API_NOT_READY" ? "The backend did not return an OTP registration response. Update the backend before registering again."
                    : "Unable to request a verification code. Check your connection and try again.",
                true
            );
        } finally {
            // Never keep the submitted password in the form after completion.
            $("registerPassword").value = "";
            setAuthBusy(false);
            if (!otpForm.hidden) otpCode.focus();
        }
    });

    // =========================================
    // EMAIL OTP VERIFICATION
    // =========================================

    otpCode.addEventListener("input", () => {
        otpCode.value = otpCode.value.replace(/[^0-9]/g, "").slice(0, 6);
        updateOtpCountdown();
    });

    otpForm.addEventListener("submit", async event => {
        event.preventDefault();
        if (authBusy || !pendingOtpEmail || otpAttemptsBlocked || Date.now() >= otpExpiresAt) return;

        const otp = otpCode.value.trim();
        if (!/^[0-9]{6}$/.test(otp)) {
            setAuthMessage("Enter the six-digit code from your email.", true);
            return;
        }

        setAuthBusy(true, "Verifying your email…");
        setAuthMessage("Checking your verification code.");
        const email = pendingOtpEmail;
        let verified = false;

        try {
            const data = await request(
                "/auth/verify-otp", "POST", { email, otp }, false
            );
            if (!data || data.verified !== true) {
                throw new Error("Invalid verification response.");
            }
            verified = true;
            showAuthForm(false);
            $("loginEmail").value = email;
            $("loginPassword").value = "";
            setAuthMessage("Email verified successfully. Sign in to continue.");
        } catch (error) {
            if (error.status === 429) otpAttemptsBlocked = true;
            setAuthMessage(
                error.status === 400 ? "Invalid or expired code. Check the latest email or request a new code."
                    : error.status === 429 ? "Too many attempts. Request a new code when available."
                    : error.status === 404 ? "No pending registration found. Return to registration or try signing in if already verified."
                    : error.status === 409 ? "This account is already registered. Return to sign in."
                    : "Verification could not be confirmed. Check your connection and try again.",
                true
            );
        } finally {
            otpCode.value = "";
            setAuthBusy(false);
            if (verified) $("loginPassword").focus();
            else if (!otpCode.disabled && !otpForm.hidden) otpCode.focus();
        }
    });

    resendOtpBtn.addEventListener("click", async () => {
        if (authBusy || !pendingOtpEmail || Date.now() < otpResendAt) return;
        setAuthBusy(true, "Sending a new code…");
        setAuthMessage("Requesting another verification code.");
        try {
            const data = await request(
                "/auth/resend-otp", "POST", { email: pendingOtpEmail }, false
            );
            if (!data || typeof data.expiresIn !== "number" || typeof data.resendAfter !== "number") {
                throw new Error("Invalid resend response.");
            }
            otpCode.value = "";
            startOtpCountdown(data);
            setAuthMessage("New code sent. Use the latest email.");
        } catch (error) {
            if (error.status === 429) otpResendAt = Date.now() + 60000;
            setAuthMessage(
                error.status === 429 ? "Please wait 60 seconds before requesting another code."
                    : error.status === 404 ? "No pending registration found. Return to registration."
                    : error.status === 409 ? "This account is already registered. Return to sign in."
                    : "Unable to resend the code. Check your connection and try again.",
                true
            );
        } finally {
            setAuthBusy(false);
            if (!otpCode.disabled) otpCode.focus();
        }
    });

    $("backToRegister").addEventListener("click", () => {
        if (authBusy) return;
        const email = pendingOtpEmail;
        showAuthForm(true);
        $("registerEmail").value = email;
        $("registerName").focus();
    });

    // =========================================
    // USER LOGOUT
    // =========================================

    $("logoutBtn").addEventListener("click", async () => {

        if (mutationBusy || ending) return;
        if (pushBusy) {
            showToast("Wait for the browser notification settings to finish updating.", "info");
            return;
        }

        mutationBusy = true;
        setWorkspaceBusy(true, "Signing out…");

        clearTimeout(notesTimer);
        clearTimeout(libraryTimer);
        await libraryQueue;
        if (libraryDirty()) await saveLibraryToBackend();

        await noteQueue;

        if (notesArea.value !== lastSavedNote) {

            await saveNotesToBackend();
        }

        if (ending) return;

        if (
            (notesArea.value !== lastSavedNote || libraryDirty()) &&
            !confirm(
                "Some notes could not be saved. Download a backup first if you need to keep them. Sign out and discard unsaved changes?"
            )
        ) {

            mutationBusy = false;
            setWorkspaceBusy(false);

            return;
        }

        // Explicit sign-out removes this account's subscription from this browser.
        // Closing or refreshing a tab does not unsubscribe background reminders.
        const ctx = pushContext();
        let pushResult = { safe: true };
        if (ctx) {
            try { pushResult = await removeCurrentBrowserPush(ctx); }
            catch { pushResult = { safe: false }; }
        }
        if (!pushResult.safe && !confirm("CampusHub could not confirm browser push was disabled. You can block this site's notifications in browser settings. Sign out anyway?")) {
            mutationBusy = false;
            setWorkspaceBusy(false);
            return;
        }
        endSession(pushResult.safe ? "You have signed out." : "You have signed out. Check browser notification permissions to stop any remaining push notifications.");
    });

    // Warn before closing with unsaved changes.

    window.addEventListener("beforeunload", event => {

        if (
            !ending &&
            token &&
            (
                mutationBusy || libraryDirty() ||
                notesArea.value !== lastSavedNote
            )
        ) {

            event.preventDefault();

            event.returnValue = "";
        }
    });

    // Prevent cached private dashboards after logout.

    window.addEventListener("pagehide", () => {
        stopFocusTick();
        clearTimeout(authSlowTimer);
        clearTimeout(operationTimer);
        $("operationStatus").hidden = true;

        workspace.hidden = true;

        workspace.inert = true;

        token = null;

        currentUser = null;

        clearTimeout(notesTimer);
        clearTimeout(libraryTimer);

        clearTimeout(sessionTimer);

        pendingRequests.forEach(
            controller => controller.abort()
        );
    });

    window.addEventListener("pageshow", event => {

        if (event.persisted) {
            location.reload();
        }
    });

    // Prevent overlapping data modifications.

    function runMutation(action) {

        return async (...args) => {

            if (args[0] instanceof Event) {
                args[0].preventDefault();
            }

            if (mutationBusy || ending || !token) return;

            mutationBusy = true;
            setWorkspaceBusy(true);

            try {

                await action(...args);

            } finally {

                mutationBusy = false;
                setWorkspaceBusy(false);
            }
        };
    }

    // =========================================
    // NOTIFICATION PREFERENCES AND SILENT REMINDERS
    // =========================================

    const notificationDialog = $("notificationDialog");
    const notificationForm = $("notificationForm");
    const notificationPopups = $("reminderPopups");
    let notificationPrefs = null;
    let notificationBusy = false;
    let notificationScreenEnabled = true;
    let notificationCheckTimer = null;
    let notificationOtpDeadline = 0;
    let notificationResendDeadline = 0;
    let notificationSeen = {};

    const notificationControls = ["taskReminderTime", "studyLeadMinutes", "notificationTimeZone", "saveNotificationPrefs"];

    // ===== Browser push (per device, independent of email settings) =====
    const pushScope = new URL("./", document.baseURI);
    const pushWorkerUrl = new URL("campushub-sw.js", pushScope);
    let pushBusy = false;
    let pushView = { label: "Not checked", message: "", enable: false, disable: false, active: false };

    function pushSupported() {
        return window.isSecureContext && "serviceWorker" in navigator &&
            "PushManager" in window && "Notification" in window && !!window.crypto?.subtle;
    }

    function pushContext() {
        return currentUser && token ? {
            token,
            userId: String(currentUser.id),
            storageKey: "campushub_push_device:" + API + ":" + pushScope.href + ":" + currentUser.id
        } : null;
    }

    function samePushSession(ctx) {
        return !ending && token === ctx.token && String(currentUser?.id) === ctx.userId;
    }

    function savedPushId(ctx) {
        try {
            const id = localStorage.getItem(ctx.storageKey);
            return /^[A-Za-z0-9_-]{43}$/.test(id || "") ? id : null;
        } catch { return null; }
    }

    function rememberPushId(ctx, id) {
        try {
            if (id) localStorage.setItem(ctx.storageKey, id);
            else localStorage.removeItem(ctx.storageKey);
        } catch {}
    }

    function pushError(message) {
        const error = new Error(message);
        error.userMessage = message;
        return error;
    }

    function pushErrorText(error) {
        if (error.userMessage) return error.userMessage;
        if (error.status === 503) return "Browser push is not configured on the backend. Start it with the VAPID keys.";
        if (error.status === 429) return "Device limit reached (five browsers). Disable push on an unused browser first.";
        if (error.status === 400) return "This browser push provider or its subscription is not supported. Try Chrome or Firefox.";
        if (error.status === 409) return "This subscription belongs to another account. Disable it in that account, then try again.";
        if (error.status === 401 || error.status === 403) return "Your session is no longer authorized. Sign in again and retry.";
        if (error.status === 404) return "Push API not found. Start the latest CampusHub backend.";
        if (error.name === "NotAllowedError") return "Browser notification permission was not granted.";
        return "Unable to update browser push. Check the backend, browser permissions and connection, then retry.";
    }

    function renderPushView() {
        $("pushDeviceBadge").textContent = pushBusy ? "Working…" : pushView.label;
        $("pushDeviceBadge").classList.toggle("is-confirmed", !pushBusy && pushView.active === true);
        $("pushDeviceMessage").textContent = pushView.message;
        $("pushDeviceMessage").classList.toggle("notification-error", !!pushView.error);
        $("enableBrowserPush").disabled = pushBusy || !pushView.enable || !currentUser || ending;
        $("disableBrowserPush").disabled = pushBusy || !pushView.disable || !currentUser || ending;
    }

    function setPushView(label, message, enable = false, disable = false, active = false, error = false) {
        pushView = { label, message, enable, disable, active, error };
        renderPushView();
    }

    async function pushRequest(ctx, path, method = "GET", body = null) {
        const abort = new AbortController();
        const timer = setTimeout(() => abort.abort(), 15000);
        try {
            const response = await fetch(apiEndpoint("/notifications/push" + path), {
                method,
                credentials: "omit",
                cache: "no-store",
                headers: { Accept: "application/json", Authorization: "Bearer " + ctx.token,
                    ...(body !== null ? { "Content-Type": "application/json" } : {}) },
                ...(body !== null ? { body: JSON.stringify(body) } : {}),
                signal: abort.signal
            });
            if (!response.ok) {
                const error = new Error("Push API HTTP " + response.status);
                error.status = response.status;
                throw error;
            }
            return response.status === 204 ? null : await response.json();
        } finally { clearTimeout(timer); }
    }

    function bytesToBase64Url(value) {
        return btoa(String.fromCharCode(...new Uint8Array(value)))
            .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    }

    function decodeVapidKey(value) {
        if (typeof value !== "string" || !/^[A-Za-z0-9_-]{87}$/.test(value)) {
            throw pushError("The backend returned an invalid public VAPID key.");
        }
        const decoded = atob(value.replace(/-/g, "+").replace(/_/g, "/") + "=");
        const bytes = Uint8Array.from(decoded, char => char.charCodeAt(0));
        if (bytes.length !== 65 || bytes[0] !== 4) throw pushError("The backend returned an invalid public VAPID key.");
        return bytes;
    }

    async function endpointId(subscription) {
        return bytesToBase64Url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(subscription.endpoint)));
    }

    async function getPushRegistration(create = false) {
        if (!pushSupported()) return null;
        let reg = await navigator.serviceWorker.getRegistration(pushScope.href);
        if (reg && reg.scope !== pushScope.href) reg = null;
        if (reg) {
            const workers = [reg.active, reg.waiting, reg.installing].filter(Boolean);
            if (workers.some(worker => worker.scriptURL !== pushWorkerUrl.href)) {
                throw pushError("Another service worker manages this website. Use a separate CampusHub web address.");
            }
        }
        if (!reg && !create) return null;
        if (!reg) reg = await navigator.serviceWorker.register(pushWorkerUrl.href, { scope: pushScope.href });
        const deadline = Date.now() + 10000;
        while (reg.active?.state !== "activated" && Date.now() < deadline) {
            await new Promise(resolve => setTimeout(resolve, 100));
        }
        if (reg.active?.state !== "activated" || reg.active.scriptURL !== pushWorkerUrl.href) {
            throw pushError("The CampusHub service worker could not start. Reload the page and retry.");
        }
        return reg;
    }

    async function serverPushActive(ctx, id) {
        const response = await pushRequest(ctx, "/subscriptions/" + encodeURIComponent(id));
        if (typeof response?.active !== "boolean") throw pushError("Unexpected push status response. Update the backend.");
        return response.active;
    }

    async function unsubscribeHere(reg, subscription) {
        await subscription.unsubscribe();
        const remaining = await reg.pushManager.getSubscription();
        if (remaining && remaining.endpoint === subscription.endpoint) {
            throw pushError("The browser did not remove its subscription. Try again or block notifications in browser settings.");
        }
    }

    async function refreshBrowserPush() {
        const ctx = pushContext();
        if (!ctx || ending || pushBusy) return;
        const marker = savedPushId(ctx);
        if (!pushSupported()) {
            setPushView("Unavailable", "Open CampusHub through HTTPS or localhost in a supported browser, such as Chrome or Firefox.", false, !!marker);
            return;
        }
        pushBusy = true;
        setPushView("Checking", "Checking this browser…");
        try {
            const reg = await getPushRegistration(true);
            const sub = await reg.pushManager.getSubscription();
            const id = sub ? await endpointId(sub) : null;
            const active = id ? await serverPushActive(ctx, id) : false;
            if (!samePushSession(ctx)) return;
            if (active) rememberPushId(ctx, id);
            if (Notification.permission === "denied") {
                setPushView("Blocked", "Allow notifications in your browser site settings, then reload settings.", false, !!marker || active);
            } else if (active && Notification.permission === "granted") {
                setPushView("Enabled", "Push registered on this browser. Delivery requires the backend to be running with the push scheduler enabled.", false, true, true);
            } else {
                setPushView("Off", sub && id !== marker
                    ? "A browser subscription already exists. Enabling push may replace it."
                    : "Enable browser push to receive silent reminders on this device.", true, !!marker || active);
            }
        } catch (error) {
            if (samePushSession(ctx)) setPushView("Check failed", pushErrorText(error), Notification.permission !== "denied", !!marker, false, true);
        } finally {
            pushBusy = false;
            renderPushView();
        }
    }

    $("enableBrowserPush").addEventListener("click", async () => {
        const ctx = pushContext();
        if (!ctx || ending || pushBusy || !pushSupported() || mutationBusy) return;
        pushBusy = true;
        setPushView("Enabling", "Requesting notification permission…");
        let reg = null;
        let newSub = null;
        let newId = null;
        try {
            // Must occur directly in a user gesture, not automatically on page load.
            const permission = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
            if (permission !== "granted") throw pushError("Permission was not granted. You can enable notifications in browser site settings.");
            if (!samePushSession(ctx)) return;
            const data = await pushRequest(ctx, "/public-key");
            const applicationServerKey = decodeVapidKey(data?.publicKey);
            reg = await getPushRegistration(true);
            let sub = await reg.pushManager.getSubscription();
            let marker = savedPushId(ctx);
            if (sub) {
                const id = await endpointId(sub);
                const owned = await serverPushActive(ctx, id);
                const sameKey = sub.options.applicationServerKey &&
                    bytesToBase64Url(sub.options.applicationServerKey) === data.publicKey;
                if (!owned && id !== marker) {
                    if (!confirm("A browser push subscription already exists. Replace it with push for your current CampusHub account on this browser?")) {
                        setPushView("Off", "Existing browser subscription left unchanged.", true, !!marker);
                        return;
                    }
                    await unsubscribeHere(reg, sub);
                    sub = null;
                } else if (!sameKey) {
                    // A changed VAPID public key requires a new browser subscription.
                    if (owned) await pushRequest(ctx, "/subscriptions/" + encodeURIComponent(id), "DELETE");
                    await unsubscribeHere(reg, sub);
                    if (marker === id) rememberPushId(ctx, null);
                    sub = null;
                }
            }
            const existingId = sub ? await endpointId(sub) : null;
            marker = savedPushId(ctx);
            if (marker && marker !== existingId) {
                await pushRequest(ctx, "/subscriptions/" + encodeURIComponent(marker), "DELETE");
                rememberPushId(ctx, null);
            }
            if (!samePushSession(ctx)) return;
            if (!sub) {
                sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
                newSub = sub;
                newId = await endpointId(sub);
            }
            const id = await endpointId(sub);
            const p256dh = sub.getKey("p256dh");
            const auth = sub.getKey("auth");
            if (!p256dh || !auth) throw pushError("The browser did not provide subscription encryption keys.");
            if (!samePushSession(ctx)) throw pushError("Your session changed. Sign in and retry.");
            const result = await pushRequest(ctx, "/subscriptions", "POST", {
                endpoint: sub.endpoint, p256dh: bytesToBase64Url(p256dh), auth: bytesToBase64Url(auth)
            });
            if (result?.active !== true || result.id !== id) throw pushError("The backend did not confirm this device registration.");
            if (!samePushSession(ctx)) throw pushError("Your session changed. Sign in and retry.");
            rememberPushId(ctx, id);
            setPushView("Enabled", "Push registered on this browser. It uses your saved task time, study lead time and time zone.", false, true, true);
            newSub = null;
        } catch (error) {
            // Roll back a new local subscription if server registration fails.
            if (newSub && reg) {
                try { await unsubscribeHere(reg, newSub); } catch {}
                if (newId) {
                    try { await pushRequest(ctx, "/subscriptions/" + encodeURIComponent(newId), "DELETE"); } catch {}
                }
            }
            if (samePushSession(ctx)) setPushView("Not confirmed", pushErrorText(error), Notification.permission !== "denied", !!savedPushId(ctx), false, true);
        } finally {
            pushBusy = false;
            renderPushView();
        }
    });

    async function removeCurrentBrowserPush(ctx) {
        const marker = savedPushId(ctx);
        const ids = new Set(marker ? [marker] : []);
        let reg = null, sub = null, id = null;
        let ownSubscription = false, unknown = false;
        try {
            reg = await getPushRegistration(false);
            sub = reg ? await reg.pushManager.getSubscription() : null;
            if (sub) {
                id = await endpointId(sub);
                ownSubscription = marker === id || await serverPushActive(ctx, id);
                if (ownSubscription) ids.add(id);
            }
        } catch { unknown = true; }
        const deleted = new Set();
        for (const knownId of ids) {
            try {
                await pushRequest(ctx, "/subscriptions/" + encodeURIComponent(knownId), "DELETE");
                deleted.add(knownId);
            } catch {}
        }
        if (marker && deleted.has(marker)) rememberPushId(ctx, null);
        let browserRemoved = false;
        if (ownSubscription && sub && reg) {
            try {
                await unsubscribeHere(reg, sub);
                browserRemoved = true;
            } catch {}
            // Dismiss any previously displayed CampusHub notifications for this device.
            try { for (const notification of await reg.getNotifications()) notification.close(); } catch {}
        }
        const safe = !unknown && (!ownSubscription || browserRemoved || deleted.has(id));
        if (safe && marker && !deleted.has(marker) && (browserRemoved || !sub || marker !== id)) {
            // Keep the ID so the stale backend row can be cleaned during a future enable.
            return { safe: true, message: "Push stopped on this browser. The backend record could not be removed; it may expire later." };
        }
        return { safe, message: safe ? "Browser push disabled for this account." :
            "Could not confirm push was disabled. Retry or block CampusHub notifications in browser site settings." };
    }

    $("disableBrowserPush").addEventListener("click", async () => {
        const ctx = pushContext();
        if (!ctx || ending || pushBusy || mutationBusy) return;
        pushBusy = true;
        setPushView("Disabling", "Removing this device subscription…");
        try {
            const result = await removeCurrentBrowserPush(ctx);
            if (samePushSession(ctx)) setPushView(result.safe ? "Off" : "Check failed", result.message,
                pushSupported() && Notification.permission !== "denied", !result.safe || !!savedPushId(ctx), false, !result.safe);
        } finally {
            pushBusy = false;
            renderPushView();
        }
    });

    function notificationStorageKey(suffix) {
        return "campushub_notifications:" + API + ":" + currentUser.id + ":" + suffix;
    }

    function notificationMessage(message, error = false) {
        $("notificationMessage").textContent = message;
        $("notificationMessage").classList.toggle("notification-error", error);
    }

    function validNotificationZone(zone) {
        if (typeof zone !== "string" || zone.length > 64 || !zone.trim()) return false;
        try { new Intl.DateTimeFormat("en-US", { timeZone: zone }).format(); return true; }
        catch { return false; }
    }

    function readNotificationPrefs(data) {
        if (!data || typeof data.taskEmailEnabled !== "boolean" ||
            typeof data.studyEmailEnabled !== "boolean" || typeof data.emailVerified !== "boolean" ||
            !validNotificationZone(data.timeZone) || typeof data.taskReminderTime !== "string" ||
            !/^([01][0-9]|2[0-3]):[0-5][0-9](?::[0-5][0-9])?$/.test(data.taskReminderTime) ||
            !Number.isInteger(data.studyLeadMinutes) || data.studyLeadMinutes < 5 || data.studyLeadMinutes > 120) {
            throw new Error("Invalid notification settings.");
        }
        return { ...data, taskReminderTime: data.taskReminderTime.slice(0, 5) };
    }

    function renderNotificationPrefs() {
        $("notificationEmail").textContent = currentUser?.email || "";
        $("screenReminderEnabled").checked = notificationScreenEnabled;
        const verified = notificationPrefs?.emailVerified === true;
        $("notificationVerifiedBadge").textContent = !notificationPrefs ? "Not loaded" : verified ? "Confirmed" : "Not confirmed";
        $("notificationVerifiedBadge").classList.toggle("is-confirmed", verified);
        $("notificationVerifyArea").hidden = !notificationPrefs || verified;
        if (notificationPrefs) {
            $("taskEmailEnabled").checked = notificationPrefs.taskEmailEnabled;
            $("studyEmailEnabled").checked = notificationPrefs.studyEmailEnabled;
            $("taskReminderTime").value = notificationPrefs.taskReminderTime;
            $("studyLeadMinutes").value = notificationPrefs.studyLeadMinutes;
            $("notificationTimeZone").value = notificationPrefs.timeZone;
        }
        updateNotificationControls();
    }

    function updateNotificationControls() {
        const ready = !!notificationPrefs && !notificationBusy;
        const verified = notificationPrefs?.emailVerified === true;
        const cooldown = Math.max(0, Math.ceil((notificationResendDeadline - Date.now()) / 1000));
        const remaining = Math.max(0, Math.ceil((notificationOtpDeadline - Date.now()) / 1000));
        notificationControls.forEach(id => $(id).disabled = !ready);
        $("taskEmailEnabled").disabled = !ready || !verified;
        $("studyEmailEnabled").disabled = !ready || !verified;
        $("reloadNotificationPrefs").disabled = notificationBusy;
        $("sendNotificationOtp").disabled = !ready || verified || cooldown > 0;
        $("sendNotificationOtp").textContent = cooldown > 0 ? "Resend code (" + cooldown + "s)" :
            notificationOtpDeadline ? "Resend confirmation code" : "Send confirmation code";
        $("notificationOtpArea").hidden = !notificationOtpDeadline || verified;
        $("notificationOtp").disabled = !ready || verified || remaining === 0;
        $("verifyNotificationOtp").disabled = !ready || verified || remaining === 0 ||
            !/^[0-9]{6}$/.test($("notificationOtp").value);
        $("notificationOtpTimer").textContent = remaining > 0
            ? "Code expires in " + String(Math.floor(remaining / 60)).padStart(2, "0") + ":" + String(remaining % 60).padStart(2, "0")
            : "Code expired. Request a new code.";
    }

    function notificationError(error, fallback) {
        if (error.status === 403) return "Confirm your email before enabling email reminders.";
        if (error.status === 429) return "Request limit reached. Wait before trying again.";
        if (error.status === 503) return "Email delivery is temporarily unavailable.";
        if (error.status === 409) return "Settings changed elsewhere. Reload settings and try again.";
        if (error.status === 404) return "Notification API not available. Start the latest CampusHub backend.";
        return fallback;
    }

    async function loadNotificationPrefs(showMessage = false) {
        if (!token || !currentUser || ending || notificationBusy) return;
        notificationBusy = true;
        updateNotificationControls();
        if (showMessage) notificationMessage("Loading settings…");
        try {
            notificationPrefs = readNotificationPrefs(await apiRequest("/notifications/preferences"));
            renderNotificationPrefs();
            if (showMessage) notificationMessage("");
        } catch (error) {
            if (!ending && showMessage) notificationMessage(notificationError(error, "Unable to load notification settings. Reload to retry."), true);
        } finally {
            notificationBusy = false;
            if (!ending) updateNotificationControls();
        }
    }

    $("openNotifications").addEventListener("click", async () => {
        if (!token || ending || mutationBusy || workspace.hidden || notificationDialog.open ||
            document.querySelector("dialog[open]")) return;
        notificationDialog.showModal();
        renderNotificationPrefs();
        await Promise.all([loadNotificationPrefs(true), refreshBrowserPush()]);
    });

    $("closeNotifications").addEventListener("click", () => notificationDialog.close());
    $("reloadNotificationPrefs").addEventListener("click", () => {
        loadNotificationPrefs(true);
        refreshBrowserPush();
    });

    $("notificationOtp").addEventListener("input", () => {
        $("notificationOtp").value = $("notificationOtp").value.replace(/[^0-9]/g, "").slice(0, 6);
        updateNotificationControls();
    });

    $("sendNotificationOtp").addEventListener("click", async () => {
        if (notificationBusy || !notificationPrefs || notificationPrefs.emailVerified ||
            Date.now() < notificationResendDeadline) return;
        notificationBusy = true;
        updateNotificationControls();
        notificationMessage("Sending confirmation code…");
        try {
            const data = await apiRequest("/notifications/email-verification/send", "POST");
            if (data?.verified === true) {
                notificationPrefs.emailVerified = true;
                notificationOtpDeadline = notificationResendDeadline = 0;
                renderNotificationPrefs();
                notificationMessage("Your email is already confirmed.");
            } else {
                if (!Number.isFinite(data?.expiresIn) || !Number.isFinite(data?.resendAfter)) throw new Error("Invalid response");
                notificationOtpDeadline = Date.now() + data.expiresIn * 1000;
                notificationResendDeadline = Date.now() + data.resendAfter * 1000;
                $("notificationOtp").value = "";
                notificationMessage("Code sent. Check your inbox or spam folder.");
            }
        } catch (error) {
            if (!ending) {
                if (error.status === 429 || error.status === 503) notificationResendDeadline = Date.now() + 60000;
                notificationMessage(notificationError(error, "Unable to send a confirmation code."), true);
            }
        } finally {
            notificationBusy = false;
            if (!ending) {
                updateNotificationControls();
                if (!$("notificationOtpArea").hidden && !$("notificationOtp").disabled && notificationDialog.open) $("notificationOtp").focus();
            }
        }
    });

    $("verifyNotificationOtp").addEventListener("click", async () => {
        const otp = $("notificationOtp").value;
        if (notificationBusy || !notificationPrefs || !/^[0-9]{6}$/.test(otp) ||
            Date.now() >= notificationOtpDeadline) return;
        notificationBusy = true;
        updateNotificationControls();
        notificationMessage("Verifying your email…");
        try {
            const data = await apiRequest("/notifications/email-verification/verify", "POST", { otp });
            if (data?.verified !== true) throw new Error("Verification not confirmed.");
            notificationPrefs.emailVerified = true;
            notificationOtpDeadline = notificationResendDeadline = 0;
            renderNotificationPrefs();
            notificationMessage("Email confirmed. Choose your reminders and save.");
        } catch (error) {
            if (!ending) {
                if (error.status === 429) notificationOtpDeadline = Date.now();
                notificationMessage(notificationError(error, "Invalid or expired code. Check the latest email or resend."), true);
            }
        } finally {
            $("notificationOtp").value = "";
            notificationBusy = false;
            if (!ending) updateNotificationControls();
        }
    });

    notificationForm.addEventListener("submit", async event => {
        event.preventDefault();
        if (!notificationPrefs || notificationBusy || !token || ending) return;
        const zone = $("notificationTimeZone").value.trim();
        const time = $("taskReminderTime").value;
        const lead = Number($("studyLeadMinutes").value);
        if (!validNotificationZone(zone) || !/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(time) ||
            !Number.isInteger(lead) || lead < 5 || lead > 120) {
            notificationMessage("Enter a valid time zone, time, and lead time from 5 to 120 minutes.", true);
            return;
        }
        notificationBusy = true;
        updateNotificationControls();
        notificationMessage("Saving settings…");
        try {
            notificationPrefs = readNotificationPrefs(await apiRequest("/notifications/preferences", "PUT", {
                taskEmailEnabled: $("taskEmailEnabled").checked,
                studyEmailEnabled: $("studyEmailEnabled").checked,
                timeZone: zone, taskReminderTime: time + ":00", studyLeadMinutes: lead
            }));
            renderNotificationPrefs();
            notificationMessage("Notification settings saved.");
            checkReminderPopups();
        } catch (error) {
            if (!ending) notificationMessage(notificationError(error, "Could not save settings. Try again."), true);
        } finally {
            notificationBusy = false;
            if (!ending) updateNotificationControls();
        }
    });

    $("screenReminderEnabled").addEventListener("change", () => {
        if (!currentUser || ending) return;
        notificationScreenEnabled = $("screenReminderEnabled").checked;
        try { localStorage.setItem(notificationStorageKey("screen"), notificationScreenEnabled ? "on" : "off"); }
        catch {}
        if (!notificationScreenEnabled) notificationPopups.replaceChildren();
        else checkReminderPopups();
    });

    // Convert the current instant to wall-clock time in the configured IANA zone.
    // In-app reminders run only while the workspace is visible and use loaded tasks.
    function reminderWallTime(now, zone) {
        const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
            timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit",
            hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23"
        }).formatToParts(now).map(part => [part.type, part.value]));
        return { date: parts.year + "-" + parts.month + "-" + parts.day,
            epoch: Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second) };
    }

    function reminderWallInstant(date, time) {
        if (!isValidDate(date) || typeof time !== "string" ||
            !/^([01][0-9]|2[0-3]):[0-5][0-9](?::[0-5][0-9])?$/.test(time)) return NaN;
        const [y,m,d] = date.split("-").map(Number);
        const [h,min,sec = 0] = time.split(":").map(Number);
        return Date.UTC(y, m - 1, d, h, min, sec);
    }

    function readReminderSeen() {
        try {
            const saved = JSON.parse(localStorage.getItem(notificationStorageKey("seen")) || "{}");
            if (saved && typeof saved === "object" && !Array.isArray(saved)) {
                const cutoff = Date.now() - 7 * 86400000;
                for (const [key, stamp] of Object.entries(saved)) {
                    if (typeof stamp === "number" && stamp >= cutoff) notificationSeen[key] = stamp;
                }
            }
        } catch {}
    }

    function showReminderPopup(key, title, detail, route) {
        if (notificationSeen[key] || notificationPopups.children.length >= 3) return;
        notificationSeen[key] = Date.now();
        try { localStorage.setItem(notificationStorageKey("seen"), JSON.stringify(notificationSeen)); } catch {}
        const popup = document.createElement("article");
        popup.className = "reminder-popup";
        const head = document.createElement("div");
        head.className = "reminder-popup-head";
        const label = document.createElement("strong");
        label.textContent = title;
        const dismiss = document.createElement("button");
        dismiss.type = "button";
        dismiss.className = "dialog-close";
        dismiss.textContent = "×";
        dismiss.setAttribute("aria-label", "Dismiss reminder");
        dismiss.addEventListener("click", () => { popup.remove(); checkReminderPopups(); });
        head.append(label, dismiss);
        const body = document.createElement("p");
        body.textContent = detail;
        const open = document.createElement("button");
        open.type = "button";
        open.className = "theme-toggle";
        open.textContent = route === "tasks" ? "Open tasks" : "Open study planner";
        open.addEventListener("click", () => {
            if (!token || ending || mutationBusy) return;
            popup.remove();
            navigateTo(route, true, true);
        });
        popup.append(head, body, open);
        notificationPopups.append(popup);
    }

    function checkReminderPopups() {
        if (!notificationPrefs || !notificationScreenEnabled || !token || !currentUser ||
            ending || workspace.hidden || document.hidden) return;
        readReminderSeen();
        const prefs = notificationPrefs;
        const wall = reminderWallTime(new Date(), prefs.timeZone);
        for (const task of tasks) {
            if (task.completed || task.dueDate !== wall.date) continue;
            const due = reminderWallInstant(task.dueDate, prefs.taskReminderTime);
            if (wall.epoch >= due && wall.epoch < due + 3600000) {
                showReminderPopup("task:" + task.id + ":" + task.dueDate,
                    "Task deadline today", task.name, "tasks");
            }
        }
        for (const session of sessions) {
            if (session.completed) continue;
            const start = reminderWallInstant(session.date, session.time);
            if (wall.epoch >= start - prefs.studyLeadMinutes * 60000 && wall.epoch < start) {
                showReminderPopup("study:" + session.id + ":" + session.date + ":" + session.time,
                    "Upcoming study session", session.subject + " · " + session.time, "planner");
            }
        }
    }

    function startNotificationReminders() {
        clearInterval(notificationCheckTimer);
        notificationSeen = {};
        notificationScreenEnabled = true;
        try { notificationScreenEnabled = localStorage.getItem(notificationStorageKey("screen")) !== "off"; } catch {}
        readReminderSeen();
        loadNotificationPrefs().then(() => { if (!ending) checkReminderPopups(); });
        let ticks = 0;
        notificationCheckTimer = setInterval(() => {
            if (notificationDialog.open) updateNotificationControls();
            if (++ticks % 15 === 0) checkReminderPopups();
        }, 1000);
    }

    function stopNotificationReminders() {
        clearInterval(notificationCheckTimer);
        notificationPrefs = null;
        notificationOtpDeadline = notificationResendDeadline = 0;
        notificationSeen = {};
        $("notificationOtp").value = "";
        notificationPopups.replaceChildren();
        if (notificationDialog.open) notificationDialog.close();
    }

    // =========================================
    // TOAST NOTIFICATIONS
    // =========================================

    function showToast(
        message,
        type = "success",
        duration = 3000
    ) {

        const container = $("toastContainer");

        if (!container) return;

        const toast = document.createElement("div");

        toast.className = `toast toast-${type}`;

        const symbols = {
            success: "✓",
            error: "!",
            info: "i"
        };

        const icon = document.createElement("span");

        icon.className = "toast-icon";

        icon.textContent = symbols[type] || "i";

        const text = document.createElement("span");

        text.className = "toast-text";

        text.textContent = message;

        const close = document.createElement("button");

        close.type = "button";

        close.className = "toast-close";

        close.setAttribute(
            "aria-label",
            "Dismiss notification"
        );

        close.textContent = "×";

        close.addEventListener(
            "click",
            () => dismissToast(toast)
        );

        toast.append(icon, text, close);

        // Keep only the latest notification. Cancel any pending timers
        // from the previous toast so rapid actions cannot create a stack.
        for (const previous of Array.from(container.children)) {
            clearTimeout(previous._timeout);
            clearTimeout(previous._removeTimeout);
        }
        container.replaceChildren(toast);

        requestAnimationFrame(() => {
            if (container.firstElementChild === toast &&
                !toast.classList.contains("hide")) {
                toast.classList.add("show");
            }
        });

        toast._timeout = window.setTimeout(
            () => dismissToast(toast),
            duration
        );
    }

    function dismissToast(toast) {

        if (!toast || toast.classList.contains("hide")) {
            return;
        }

        clearTimeout(toast._timeout);

        toast.classList.remove("show");

        toast.classList.add("hide");

        toast.addEventListener(
            "transitionend",
            () => toast.remove(),
            { once: true }
        );

        toast._removeTimeout = window.setTimeout(
            () => toast.remove(),
            350
        );
    }

    // =========================================
    // MOBILE NAVIGATION
    // =========================================

    function openSidebar() {

        sidebar.classList.add("open");

        sidebarOverlay.classList.add("show");

        document.body.classList.add("menu-open");

        menuToggle.setAttribute(
            "aria-expanded",
            "true"
        );

        menuToggle.setAttribute(
            "aria-label",
            "Close navigation"
        );
    }

    function closeSidebar() {

        sidebar.classList.remove("open");

        sidebarOverlay.classList.remove("show");

        document.body.classList.remove("menu-open");

        menuToggle.setAttribute(
            "aria-expanded",
            "false"
        );

        menuToggle.setAttribute(
            "aria-label",
            "Open navigation"
        );
    }

    let sidebarCollapsed = false;
    try { sidebarCollapsed = localStorage.getItem("campushub_sidebar_collapsed") === "true"; } catch {}
    function applySidebarPreference(collapsed) {
        sidebarCollapsed = collapsed;
        document.body.classList.toggle("sidebar-collapsed", collapsed);
        const toggle = $("desktopSidebarToggle");
        toggle.setAttribute("aria-expanded", String(!collapsed));
        toggle.setAttribute("aria-label", collapsed ? "Expand sidebar" : "Collapse sidebar");
        toggle.title = collapsed ? "Expand sidebar" : "Collapse sidebar";
    }
    applySidebarPreference(sidebarCollapsed);
    $("desktopSidebarToggle").addEventListener("click", () => {
        applySidebarPreference(!sidebarCollapsed);
        try { localStorage.setItem("campushub_sidebar_collapsed", String(sidebarCollapsed)); } catch {}
    });

    menuToggle.addEventListener("click", () => {

        sidebar.classList.contains("open")
            ? closeSidebar()
            : openSidebar();
    });

    sidebarClose.addEventListener(
        "click",
        closeSidebar
    );

    sidebarOverlay.addEventListener(
        "click",
        closeSidebar
    );

    document.addEventListener("keydown", event => {

        if (event.key === "Escape") {
            closeSidebar();
        }
    });

    window.addEventListener("resize", () => {

        if (window.innerWidth > 850) {
            closeSidebar();
        }
    });

    // =========================================
    // DARK MODE
    // =========================================

    const themeToggle = $("themeToggle");

    const themeIcon = $("themeIcon");

    const themeText = $("themeText");

    function applyTheme(theme) {

        const dark = theme === "dark";

        document.body.classList.toggle(
            "dark-theme",
            dark
        );

        themeIcon.textContent = dark ? "☀" : "☾";

        themeText.textContent = dark
            ? "Light Mode"
            : "Dark Mode";

        $("authThemeToggle").textContent = dark
            ? "Light mode"
            : "Dark mode";

        themeToggle.setAttribute(
            "aria-label",
            dark
                ? "Switch to light mode"
                : "Switch to dark mode"
        );
    }

    let savedTheme = "light";

    try {

        savedTheme =
            localStorage.getItem("campushub_theme") || "light";

    } catch {}

    applyTheme(savedTheme);

    themeToggle.addEventListener("click", () => {

        savedTheme = document.body.classList.contains("dark-theme")
            ? "light"
            : "dark";

        try {

            localStorage.setItem(
                "campushub_theme",
                savedTheme
            );

        } catch {}

        applyTheme(savedTheme);

        showToast(
            `${savedTheme === "dark" ? "Dark" : "Light"} mode enabled.`,
            "info"
        );
    });

    $("authThemeToggle").addEventListener(
        "click",
        () => themeToggle.click()
    );

    // =========================================
    // SECURITY HELPER
    // =========================================

    function escapeHTML(value) {

        return String(value).replace(/[&<>"']/g, char => ({

            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&#39;"

        })[char]);
    }

    // =========================================
    // DATE HELPERS
    // =========================================

    function getLocalDateString(date) {

        return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    }

    function getStartOfWeek(date = new Date()) {

        const start = new Date(

            date.getFullYear(),
            date.getMonth(),
            date.getDate()

        );

        const day = start.getDay();

        start.setDate(
            start.getDate() + (day === 0 ? -6 : 1 - day)
        );

        return start;
    }

    function getWeekDays() {

        const monday = getStartOfWeek();

        return Array.from({ length: 7 }, (_, i) => {

            const date = new Date(monday);

            date.setDate(monday.getDate() + i);

            return date;
        });
    }

    function isValidDate(value) {

        if (
            typeof value !== "string" ||
            !/^\d{4}-\d{2}-\d{2}$/.test(value)
        ) {

            return false;
        }

        const [year, month, day] =
            value.split("-").map(Number);

        const date = new Date(year, month - 1, day);

        return (

            year >= 1000 &&
            date.getFullYear() === year &&
            date.getMonth() === month - 1 &&
            date.getDate() === day

        );
    }

    function isDateInCurrentWeek(value) {

        if (!isValidDate(value)) return false;

        const start = getStartOfWeek();

        const end = new Date(start);

        end.setDate(end.getDate() + 7);

        const [y, m, d] = value.split("-").map(Number);

        const date = new Date(y, m - 1, d);

        return date >= start && date < end;
    }

    // =========================================
    // TASK MANAGEMENT
    // =========================================

    // Presets plus the account's existing task categories, with a separate custom option.
    function populateTaskCategoryChoice(select, selected = select.value) {
        const categories = [...new Set([...presetTaskCategories, ...tasks.map(task => task.category).filter(Boolean)])];
        const options = [["", "Uncategorized"], ...categories.map(category => ["cat:" + category, category]), ["custom", "+ Custom category"]];
        select.replaceChildren(...options.map(([value, name]) => {
            const option = document.createElement("option");
            option.value = value;
            option.textContent = name;
            return option;
        }));
        select.value = options.some(([value]) => value === selected) ? selected : "";
    }

    function updateCustomCategoryField(select, fieldId, input, focus = false) {
        const custom = select.value === "custom";
        $(fieldId).hidden = !custom;
        input.disabled = !custom;
        input.required = custom;
        if (custom && focus) input.focus();
    }

    function readTaskCategory(select, input) {
        if (select.value === "custom") {
            const category = input.value.trim();
            return category && category.length <= 40 ? category : null;
        }
        return select.value.startsWith("cat:") ? select.value.slice(4, 44) : "";
    }

    async function addTask(event) {

        event.preventDefault();

        const name = taskInput.value.trim();

        const priority = taskPriority.value;
        const category = readTaskCategory(taskCategoryChoice, taskCategory);
        const dueDate = taskDueDate.value;

        if (category === null) {
            showToast("Enter a custom category name (1–40 characters).", "error");
            return;
        }

        if (dueDate && !isValidDate(dueDate)) {
            showToast("Please choose a valid due date.", "error");
            return;
        }

        if (!name) {

            showToast(
                "Please enter a task name.",
                "error"
            );

            taskInput.focus();

            return;
        }

        const payload = {
            name,
            completed: false,
            priority, category, dueDate, inProgress: false
        };

        try {

            const created = await apiRequest(
                "/tasks",
                "POST",
                payload
            );

            tasks.push(normalizeTask(created));

            taskForm.reset();

            taskPriority.value = "medium";
            taskCategoryChoice.value = "";
            taskCategory.value = "";
            updateCustomCategoryField(taskCategoryChoice, "taskCustomCategoryField", taskCategory);
            taskDueDate.value = "";

            updateTaskSyncNotice();

            displayTasks();

            showToast("Task added successfully.");

        } catch (error) {

            console.error(error);

            showToast(
                "Unable to add task. Please try again.",
                "error"
            );
        }
    }

    async function toggleTask(id) {
        const task = tasks.find(item => String(item.id) === String(id));
        if (task) await setTaskStatus(id, task.completed ? "todo" : "completed");
    }

    async function setTaskStatus(id, status) {
        const task = tasks.find(item => String(item.id) === String(id));
        if (!task || !taskStatuses.includes(status) || status === taskStatus(task)) return;
        if (task.localOnly) {
            displayTasks();
            showToast("Refresh tasks to finish syncing older details before editing this task.", "info");
            return;
        }
        const completed = status === "completed";
        try {
            const updated = await apiRequest("/tasks/" + id, "PUT", taskWritePayload(task, {
                completed, inProgress: status === "in-progress"
            }));
            Object.assign(task, normalizeTask(updated));
            updateTaskSyncNotice();
            displayTasks();
            showToast(completed ? "Task marked as completed." : "Task moved to " + taskStatusLabels[status] + ".");
        } catch (error) {
            displayTasks();
            taskWriteFailed(error, "Unable to update task. Refresh tasks before retrying if needed.");
        }
    }

    async function deleteTask(id) {
        const task = tasks.find(item => String(item.id) === String(id));
        if (!task || !confirm("Are you sure you want to delete this task?")) return;
        try {
            await apiRequest(taskDeleteEndpoint(task), "DELETE");
            tasks = tasks.filter(item => String(item.id) !== String(id));
            updateTaskSyncNotice();
            displayTasks();
            showToast("Task deleted.", "info");
        } catch (error) {
            taskWriteFailed(error, "Unable to delete task.");
        }
    }

    function openTaskEditor(id) {
        if (mutationBusy || ending || !token || taskEditDialog.open) return;
        const task = tasks.find(item => String(item.id) === String(id));
        if (!task) return;
        if (task.localOnly) {
            showToast("Refresh tasks to finish syncing older details before editing this task.", "info");
            return;
        }
        editingTaskId = task.id;
        $("taskEditName").value = task.name;
        $("taskEditPriority").value = task.priority;
        populateTaskCategoryChoice(taskEditCategoryChoice, task.category ? "cat:" + task.category : "");
        $("taskEditCategory").value = "";
        updateCustomCategoryField(taskEditCategoryChoice, "taskEditCustomCategoryField", $("taskEditCategory"));
        $("taskEditCategoryError").hidden = true;
        $("taskEditDueDate").value = task.dueDate || "";
        taskEditDialog.showModal();
        $("taskEditName").focus();
    }

    function saveTaskEdit(event) {
        event.preventDefault();
        const task = tasks.find(item => String(item.id) === String(editingTaskId));
        if (!task || !taskEditDialog.open || task.localOnly) return;
        const name = $("taskEditName").value.trim();
        const priority = $("taskEditPriority").value;
        const category = readTaskCategory(taskEditCategoryChoice, $("taskEditCategory"));
        const dueDate = $("taskEditDueDate").value;
        if (category === null) {
            $("taskEditCategoryError").textContent = "Enter a custom category name (1–40 characters).";
            $("taskEditCategoryError").hidden = false;
            $("taskEditCategory").focus();
            return;
        }
        if (!name || name.length > 120 || !["high", "medium", "low"].includes(priority) ||
            (dueDate && !isValidDate(dueDate))) {
            showToast("Enter a valid task name, priority and due date.", "error");
            return;
        }
        taskEditDialog.close();
        return runMutation(async () => {
            try {
                const updated = await apiRequest("/tasks/" + task.id, "PUT",
                    taskWritePayload(task, {name, priority, category, dueDate}));
                Object.assign(task, normalizeTask(updated));
                updateTaskSyncNotice();
                displayTasks();
                showToast("Task updated successfully.");
            } catch (error) {
                displayTasks();
                taskWriteFailed(error, "Unable to update task. Refresh tasks before retrying if needed.");
            }
        })();
    }

    // =========================================
    // TASK SEARCH, FILTERS AND BOARD
    // =========================================

    function taskDueState(task, today = getLocalDateString(new Date())) {
        if (!task.dueDate) return "none";
        if (task.completed) return "completed";
        return task.dueDate < today ? "overdue" : task.dueDate === today ? "today" : "upcoming";
    }

    function updateCategoryOptions() {
        const selected = taskCategoryFilter.value || "all";
        const categories = [...new Set(tasks.map(task => task.category).filter(Boolean))].sort((a, b) => a.localeCompare(b));
        const options = [["all", "All categories"], ["none", "Uncategorized"], ...categories.map(category => ["cat:" + category, category])];
        taskCategoryFilter.replaceChildren(...options.map(([value, name]) => {
            const option = document.createElement("option");
            option.value = value;
            option.textContent = name;
            return option;
        }));
        taskCategoryFilter.value = options.some(([value]) => value === selected) ? selected : "all";
    }

    function getFilteredTasks() {
        const term = taskSearch.value.trim().toLowerCase();
        const status = taskFilter.value;
        const category = taskCategoryFilter.value;
        const due = taskDueFilter.value;
        const today = getLocalDateString(new Date());
        const results = tasks.filter(task =>
            (task.name.toLowerCase().includes(term) || (task.category || "").toLowerCase().includes(term)) &&
            (status === "all" || (status === "pending" ? !task.completed : taskStatus(task) === status)) &&
            (taskPriorityFilter.value === "all" || task.priority === taskPriorityFilter.value) &&
            (category === "all" || (category === "none" ? !task.category : "cat:" + task.category === category)) &&
            (due === "all" || (due === "none" ? !task.dueDate : taskDueState(task, today) === due))
        );
        const newest = (a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0) || Number(b.id) - Number(a.id);
        const priorityRank = { high: 0, medium: 1, low: 2 };
        return results.sort((a, b) => {
            switch (taskSort.value) {
                case "due": return (a.dueDate || "9999-99-99").localeCompare(b.dueDate || "9999-99-99") || newest(a, b);
                case "priority": return priorityRank[a.priority] - priorityRank[b.priority] || newest(a, b);
                case "name": return a.name.localeCompare(b.name) || newest(a, b);
                default: return newest(a, b);
            }
        });
    }

    function renderTaskCard(task) {
        const li = document.createElement("li");
        li.className = "task-item";
        const state = taskDueState(task);
        const dateLabel = state === "overdue" ? "Overdue · " : state === "today" ? "Due today · " : "Due ";
        li.innerHTML = `
            <div class="task-left">
                <input type="checkbox" ${task.completed ? "checked" : ""} aria-label="Complete ${escapeHTML(task.name)}">
                <div class="task-title-wrap">
                    <span class="task-name ${task.completed ? "completed" : ""}">${escapeHTML(task.name)}</span>
                    <div class="task-chips">
                        <span class="priority-badge priority-${task.priority}">${task.priority} priority</span>
                        ${task.category ? '<span class="task-chip">' + escapeHTML(task.category) + '</span>' : ""}
                        ${task.dueDate ? '<span class="task-chip task-due-' + state + '">' + dateLabel + escapeHTML(formatDate(task.dueDate)) + '</span>' : ""}
                    </div>
                </div>
            </div>
            <div class="task-meta">
                <select class="task-status-select" aria-label="Status of ${escapeHTML(task.name)}">
                    ${taskStatuses.map(status => '<option value="' + status + '"' + (taskStatus(task) === status ? ' selected' : '') + '>' + taskStatusLabels[status] + '</option>').join("")}
                </select>
                <div class="task-actions">
                    <button class="edit-btn" type="button" aria-label="Edit ${escapeHTML(task.name)}">Edit</button>
                    <button class="delete-btn" type="button" aria-label="Delete ${escapeHTML(task.name)}">Delete</button>
                </div>
            </div>`;
        li.querySelector("input").addEventListener("change", () => runMutation(toggleTask)(task.id));
        const statusSelect = li.querySelector(".task-status-select");
        statusSelect.addEventListener("change", () => runMutation(setTaskStatus)(task.id, statusSelect.value));
        li.querySelector(".edit-btn").addEventListener("click", () => openTaskEditor(task.id));
        li.querySelector(".delete-btn").addEventListener("click", () => runMutation(deleteTask)(task.id));
        return li;
    }

    function setTaskLayout(layout) {
        taskLayout = layout;
        displayTasks();
    }

    function resetTaskFilters() {
        taskSearch.value = "";
        taskFilter.value = "all";
        taskPriorityFilter.value = "all";
        taskCategoryFilter.value = "all";
        taskDueFilter.value = "all";
        taskSort.value = "newest";
        displayTasks();
    }

    function displayTasks() {
        updateCategoryOptions();
        populateTaskCategoryChoice(taskCategoryChoice);
        updateCustomCategoryField(taskCategoryChoice, "taskCustomCategoryField", taskCategory);
        const filtered = getFilteredTasks();
        const board = taskLayout === "board";
        taskList.hidden = board;
        $("taskBoard").hidden = !board;
        $("taskListView").setAttribute("aria-pressed", String(!board));
        $("taskBoardView").setAttribute("aria-pressed", String(board));
        taskList.replaceChildren();
        const columns = [
            ["todo", "taskBoardTodo", "taskBoardTodoCount"],
            ["in-progress", "taskBoardInProgress", "taskBoardInProgressCount"],
            ["completed", "taskBoardDone", "taskBoardDoneCount"]
        ];
        for (const [status, id, countId] of columns) {
            const items = filtered.filter(task => taskStatus(task) === status);
            $(countId).textContent = items.length;
            $(id).replaceChildren();
            if (board) {
                items.forEach(task => $(id).appendChild(renderTaskCard(task)));
                if (!items.length) $(id).innerHTML = '<li class="task-board-empty">No matching tasks</li>';
            }
        }
        if (!board) {
            filtered.forEach(task => taskList.appendChild(renderTaskCard(task)));
            if (!filtered.length) taskList.innerHTML = `
                <li class="empty-state">
                    <div class="empty-state-icon">${tasks.length ? "⌕" : "✓"}</div>
                    <h3>${tasks.length ? "No matching tasks found" : "Your task list is clear"}</h3>
                    <p>${tasks.length ? "Change your search or filters." : "Add your first task above."}</p>
                </li>`;
        }
        updateTaskStats();
        $("taskCount").textContent = `Showing ${filtered.length} of ${tasks.length} ${tasks.length === 1 ? "task" : "tasks"}`;
        $("taskTodoCount").textContent = tasks.filter(task => taskStatus(task) === "todo").length;
        $("taskInProgressCount").textContent = tasks.filter(task => taskStatus(task) === "in-progress").length;
        const today = getLocalDateString(new Date());
        $("taskTodayCount").textContent = tasks.filter(task => taskDueState(task, today) === "today").length;
        $("taskOverdueCount").textContent = tasks.filter(task => taskDueState(task, today) === "overdue").length;
        updatePriorityOverview();
        updateRecentActivity();
        updateProductivityInsights();
        updateWeeklyAnalytics();
        refreshVisibleCalendar();
    }

    // =========================================
    // TASK STATISTICS
    // =========================================

    function updateTaskStats() {

        const total = tasks.length;

        const completed = tasks.filter(
            task => task.completed
        ).length;

        const pending = total - completed;

        const percent = total
            ? Math.round(completed / total * 100)
            : 0;

        $("totalTasks").textContent = total;

        $("completedTasks").textContent = completed;

        $("pendingTasks").textContent = pending;

        $("taskCount").textContent =
            `${total} ${total === 1 ? "task" : "tasks"}`;

        $("progressPercent").textContent =
            `${percent}%`;

        $("progressCompleted").textContent = completed;

        $("progressRemaining").textContent = pending;

        $("progressBar").style.width =
            `${percent}%`;
    }

    function updatePriorityOverview() {

        $("highPriorityCount").textContent =
            tasks.filter(
                task => task.priority === "high"
            ).length;

        $("mediumPriorityCount").textContent =
            tasks.filter(
                task => task.priority === "medium"
            ).length;

        $("lowPriorityCount").textContent =
            tasks.filter(
                task => task.priority === "low"
            ).length;
    }

    // =========================================
    // RECENT ACTIVITY
    // =========================================

    function updateRecentActivity() {

        const list = $("recentActivityList");

        list.innerHTML = "";

        const recent = tasks

            .filter(
                task => task.completed && task.completedAt
            )

            .sort(
                (a, b) =>
                    new Date(b.completedAt) -
                    new Date(a.completedAt)
            )

            .slice(0, 5);

        if (!recent.length) {

            list.innerHTML = `

                <li class="activity-empty">
                    No completed tasks yet. Finish a task and it will appear here.
                </li>
            `;

            return;
        }

        recent.forEach(task => {

            const date = new Date(task.completedAt);

            const dateText = Number.isNaN(date.getTime())
                ? "Completed"
                : date.toLocaleString("en-IN", {

                    day: "numeric",
                    month: "short",
                    hour: "numeric",
                    minute: "2-digit"

                });

            const li = document.createElement("li");

            li.className = "activity-item";

            li.innerHTML = `

                <div class="activity-check">✓</div>

                <div class="activity-info">

                    <strong>
                        ${escapeHTML(task.name)}
                    </strong>

                    <small>
                        Completed on ${escapeHTML(dateText)}
                    </small>

                </div>

                <span class="activity-label">
                    Completed
                </span>
            `;

            list.appendChild(li);
        });
    }

    // =========================================
    // PRODUCTIVITY INSIGHTS
    // =========================================

    function updateProductivityInsights() {

        const total = tasks.length;

        const completed = tasks.filter(
            task => task.completed
        ).length;

        const percent = total
            ? Math.round(completed / total * 100)
            : 0;

        const minutes = sessions.reduce(
            (sum, session) =>
                sum + (Number(session.duration) || 0),
            0
        );

        $("insightCompletion").textContent =
            `${percent}%`;

        $("insightProgressBar").style.width =
            `${percent}%`;

        $("insightTaskText").textContent =
            `${completed} of ${total} tasks completed`;

        $("insightStudyHours").textContent =
            `${(minutes / 60).toFixed(1)}h`;

        $("insightSessionText").textContent =
            `Across ${sessions.length} study sessions`;
    }

    // =========================================
    // WEEKLY ANALYTICS
    // =========================================

    function updateWeeklyAnalytics() {

        const days = getWeekDays();

        const taskCounts = Array(7).fill(0);

        const studyMinutes = Array(7).fill(0);

        tasks.forEach(task => {

            if (!task.completed || !task.completedAt) {
                return;
            }

            const date = new Date(task.completedAt);

            if (Number.isNaN(date.getTime())) {
                return;
            }

            const key = getLocalDateString(date);

            const index = days.findIndex(
                day => getLocalDateString(day) === key
            );

            if (index !== -1) {

                taskCounts[index]++;
            }
        });

        sessions.forEach(session => {

            if (
                !session.completed ||
                !isDateInCurrentWeek(session.date)
            ) {

                return;
            }

            const index = days.findIndex(
                day =>
                    getLocalDateString(day) === session.date
            );

            if (index !== -1) {

                studyMinutes[index] +=
                    Number(session.duration) || 0;
            }
        });

        const weeklyTotal = taskCounts.reduce(
            (sum, value) => sum + value,
            0
        );

        const totalMinutes = studyMinutes.reduce(
            (sum, value) => sum + value,
            0
        );

        const max = Math.max(...studyMinutes);

        const bestIndex = studyMinutes.indexOf(max);

        $("weeklyTasks").textContent = weeklyTotal;

        $("weeklyStudyHours").textContent =
            `${(totalMinutes / 60).toFixed(1)}h`;

        $("productiveDay").textContent = max
            ? days[bestIndex].toLocaleDateString(
                "en-IN",
                { weekday: "short" }
            )
            : "—";

        renderWeeklyChart(
            "weeklyTaskChart",
            taskCounts,
            days,
            "tasks"
        );

        renderWeeklyChart(
            "weeklyStudyChart",
            studyMinutes.map(value => value / 60),
            days,
            "hours"
        );
    }

    function renderWeeklyChart(
        id,
        values,
        days,
        type
    ) {

        const chart = $(id);

        chart.innerHTML = "";

        const max = Math.max(...values, 1);

        values.forEach((value, index) => {

            const item = document.createElement("div");

            item.className = "chart-day";

            const height = value === 0
                ? 3
                : Math.max(value / max * 100, 5);

            const display = type === "hours"
                ? `${Number(value.toFixed(1))}h`
                : value;

            const day = days[index].toLocaleDateString(
                "en-IN",
                { weekday: "short" }
            );

            item.innerHTML = `

                <span class="chart-value">
                    ${escapeHTML(display)}
                </span>

                <div class="chart-bar-area">

                    <div
                        class="chart-bar"
                        style="height:${height}%"
                        title="${escapeHTML(display)}"
                    ></div>

                </div>

                <span class="chart-day-label">
                    ${escapeHTML(day)}
                </span>
            `;

            chart.appendChild(item);
        });
    }

    // =========================================
    // STUDY PLANNER
    // =========================================

    function setDateMinimum() {

        $("studyDate").min =
            getLocalDateString(new Date());
    }

    async function addStudySession(event) {

        event.preventDefault();

        const subject = $("subject").value.trim();

        const date = $("studyDate").value;

        const time = $("studyTime").value;

        const duration = Number($("duration").value);

        if (!subject || !date || !time || !duration) {

            showToast(
                "Please complete every study session field.",
                "error"
            );

            return;
        }

        if (!isValidDate(date)) {

            showToast(
                "Please enter a valid study date.",
                "error"
            );

            return;
        }

        const payload = {

            subject,
            date,
            time,
            duration,
            completed: false

        };

        try {

            const created = await apiRequest(
                "/sessions",
                "POST",
                payload
            );

            sessions.push(
                normalizeSession(created)
            );

            studyForm.reset();

            setDateMinimum();

            displaySessions();

            showToast("Study session added.");

        } catch (error) {

            console.error(error);

            showToast(
                "Unable to add study session.",
                "error"
            );
        }
    }

    async function editSession(id) {

        const session = sessions.find(
            item => String(item.id) === String(id)
        );

        if (!session) return;

        const subject = prompt(
            "Enter subject name:",
            session.subject
        );

        if (subject === null) return;

        if (!subject.trim() || subject.trim().length > 80) {

            showToast(
                "Subject name must contain 1–80 characters.",
                "error"
            );

            return;
        }

        const date = prompt(
            "Enter date in YYYY-MM-DD format:",
            session.date
        );

        if (date === null) return;

        if (!isValidDate(date.trim())) {

            showToast(
                "Enter a valid date in YYYY-MM-DD format.",
                "error"
            );

            return;
        }

        const time = prompt(
            "Enter time in HH:MM format:",
            session.time
        );

        if (time === null) return;

        if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time.trim())) {

            showToast(
                "Enter a valid time in HH:MM format.",
                "error"
            );

            return;
        }

        const duration = Number(

            prompt(
                "Enter duration in minutes:",
                session.duration
            )

        );

        if (!Number.isInteger(duration) || duration <= 0 || duration > 1440) {

            showToast(
                "Duration must be between 1 and 1440 minutes.",
                "error"
            );

            return;
        }

        try {

            const payload = {

                subject: subject.trim(),
                date: date.trim(),
                time: time.trim(),
                duration,
                completed: session.completed

            };

            const updated = await apiRequest(
                `/sessions/${id}`,
                "PUT",
                payload
            );

            Object.assign(
                session,
                normalizeSession(updated)
            );

            displaySessions();

            showToast("Study session updated.");

        } catch (error) {

            console.error(error);

            showToast(
                "Unable to update study session.",
                "error"
            );
        }
    }

    async function toggleSession(id) {

        const session = sessions.find(
            item => String(item.id) === String(id)
        );

        if (!session) return;

        const payload = {

            subject: session.subject,
            date: session.date,
            time: session.time,
            duration: session.duration,
            completed: !session.completed

        };

        try {

            const updated = await apiRequest(
                `/sessions/${id}`,
                "PUT",
                payload
            );

            Object.assign(
                session,
                normalizeSession(updated)
            );

            displaySessions();

            showToast(
                session.completed
                    ? "Study session completed."
                    : "Study session marked as pending."
            );

        } catch (error) {

            console.error(error);

            showToast(
                "Unable to update study session.",
                "error"
            );
        }
    }

    async function deleteSession(id) {

        if (!confirm(
            "Are you sure you want to delete this study session?"
        )) return;

        try {

            await apiRequest(
                `/sessions/${id}`,
                "DELETE"
            );

            sessions = sessions.filter(
                item => String(item.id) !== String(id)
            );

            displaySessions();

            showToast(
                "Study session deleted.",
                "info"
            );

        } catch (error) {

            console.error(error);

            showToast(
                "Unable to delete study session.",
                "error"
            );
        }
    }

    // =========================================
    // DATE AND TIME FORMATTING
    // =========================================

    function formatDate(value) {

        if (!isValidDate(value)) {
            return "No date";
        }

        const [year, month, day] =
            value.split("-").map(Number);

        return new Date(
            year,
            month - 1,
            day
        ).toLocaleDateString(
            "en-IN",
            {
                day: "numeric",
                month: "short",
                year: "numeric"
            }
        );
    }

    function formatTime(value) {

        if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) {

            return "No time";
        }

        const [hours, minutes] =
            value.split(":").map(Number);

        const date = new Date();

        date.setHours(hours, minutes, 0, 0);

        return date.toLocaleTimeString(

            "en-IN",

            {
                hour: "numeric",
                minute: "2-digit"
            }

        );
    }

    // =========================================
    // DISPLAY STUDY SESSIONS
    // =========================================

    function displaySessions() {

        sessionList.innerHTML = "";

        const sorted = [...sessions].sort(

            (a, b) =>
                (a.date + a.time).localeCompare(
                    b.date + b.time
                )

        );

        if (!sorted.length) {

            sessionList.innerHTML = `

                <div class="no-sessions">

                    <div>◷</div>

                    <h3>Your study planner is empty</h3>

                    <p>
                        Create a session above to organize your learning time.
                    </p>

                </div>
            `;
        }

        sorted.forEach(session => {

            const card = document.createElement("div");

            card.className =
                `session-card ${session.completed ? "is-completed" : ""}`;

            const duration = session.duration >= 60

                ? `${session.duration / 60} hour${session.duration === 60 ? "" : "s"}`

                : `${session.duration} minutes`;

            card.innerHTML = `

                <div class="session-top">

                    <h4>${escapeHTML(session.subject)}</h4>

                    <span class="session-status ${session.completed ? "status-completed" : ""}">

                        ${session.completed ? "Completed" : "Scheduled"}

                    </span>

                </div>

                <div class="session-details">

                    <span>📅 ${formatDate(session.date)}</span>

                    <span>◷ ${formatTime(session.time)}</span>

                    <span>⏱ ${duration}</span>

                </div>

                <div class="session-actions">

                    <button class="session-complete-btn" type="button">

                        ${session.completed ? "Mark Pending" : "Complete"}

                    </button>

                    <button class="session-edit-btn" type="button">
                        Edit
                    </button>

                    <button class="session-delete-btn" type="button">
                        Delete
                    </button>

                </div>
            `;

            card.querySelector(".session-complete-btn")
                .addEventListener(
                    "click",
                    () => runMutation(toggleSession)(session.id)
                );

            card.querySelector(".session-edit-btn")
                .addEventListener(
                    "click",
                    () => runMutation(editSession)(session.id)
                );

            card.querySelector(".session-delete-btn")
                .addEventListener(
                    "click",
                    () => runMutation(deleteSession)(session.id)
                );

            sessionList.appendChild(card);
        });

        updatePlannerStats();
        updateNextSession();

        updateProductivityInsights();

        updateWeeklyAnalytics();
        refreshVisibleCalendar();
    }

    function updateNextSession() {
        const next = sessions
            .filter(session => !session.completed)
            .map(session => ({ session, start: new Date(session.date + "T" + session.time).getTime() }))
            .filter(item => Number.isFinite(item.start) && item.start >= Date.now())
            .sort((a, b) => a.start - b.start)[0];
        $("nextStudyTitle").textContent = next ? next.session.subject : "No upcoming session";
        $("nextStudyTime").textContent = next
            ? new Date(next.start).toLocaleString("en-IN", {
                weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit"
            }) + " · " + next.session.duration + " min"
            : "Schedule time for your next subject.";
    }

    function updatePlannerStats() {

        const total = sessions.length;

        const completed = sessions.filter(
            item => item.completed
        ).length;

        const minutes = sessions.reduce(

            (sum, item) =>
                sum + (Number(item.duration) || 0),

            0

        );

        $("totalSessions").textContent = total;

        $("completedSessions").textContent = completed;

        $("plannerStudyHours").textContent =
            `${(minutes / 60).toFixed(1)}h`;
    }

    // =========================================
    // ACCOUNT-SPECIFIC NOTES AUTO-SAVE
    // =========================================

    function saveNotesToBackend() {

        const content = notesArea.value;

        noteQueue = noteQueue.then(async () => {

            if (!token || ending) {
                return false;
            }

            if (content === lastSavedNote) {
                return true;
            }

            try {

                await apiRequest(
                    "/notes",
                    "PUT",
                    { content }
                );

                lastSavedNote = content;

                if (notesArea.value === content) {

                    saveMessage.textContent =
                        "✓ Notes saved to your account.";

                    saveMessage.classList.add("saved");
                }

                return true;

            } catch (error) {

                if (!ending) {

                    saveMessage.textContent =
                        "Not saved. Check the connection, then edit again to retry.";

                    saveMessage.classList.remove("saved");
                }

                return false;
            }
        });

        return noteQueue;
    }

    notesArea.addEventListener("input", () => {
        updateNoteWordCount();

        if (!token || ending || mutationBusy) return;

        saveMessage.textContent = "Saving...";

        saveMessage.classList.remove("saved");

        clearTimeout(notesTimer);

        notesTimer = setTimeout(
            saveNotesToBackend,
            700
        );
    });

    async function flushNotesForBulk() {

        await flushLibrary();
        clearTimeout(notesTimer);

        await noteQueue;

        if (
            notesArea.value !== lastSavedNote &&
            !await saveNotesToBackend()
        ) {

            throw new Error(
                "Current note could not be saved."
            );
        }
    }

    // =========================================
    // CLOUD NOTEBOOKS (separate from legacy Quick Note)
    // =========================================
    const LIBRARY_LIMIT = 1000000;
    let noteLibrary = [];
    let libraryRevision = 0;
    let libraryLoaded = false;
    let libraryConflict = false;
    let libraryChanges = 0;
    let librarySavedChanges = 0;
    let libraryTimer = null;
    let libraryQueue = Promise.resolve(true);
    let activeLibraryNoteId = null;
    let notebookDialogMode = "create";
    const selectedLibraryNoteIds = new Set();
    const libraryStatus = $("libraryStatus");
    const libraryForm = $("notebookNameForm");
    const libraryDialog = $("notebookNameDialog");
    const libraryNotebookSelect = $("libraryNotebookSelect");

    const libraryDirty = () => libraryChanges !== librarySavedChanges;
    const libraryBytes = notebooks => new TextEncoder().encode(JSON.stringify(notebooks)).length;
    const validUuid = id => typeof id === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id);
    const newNoteId = () => crypto.randomUUID();

    function validNotebookCollection(notebooks) {
        if (!Array.isArray(notebooks) || notebooks.length > 50) return false;
        const notebookIds = new Set(), noteIds = new Set();
        for (const notebook of notebooks) {
            if (!notebook || !validUuid(notebook.id) || notebookIds.has(notebook.id) ||
                typeof notebook.name !== "string" || !notebook.name.trim() ||
                notebook.name.length > 80 || !Array.isArray(notebook.notes)) return false;
            notebookIds.add(notebook.id);
            for (const note of notebook.notes) {
                if (!note || !validUuid(note.id) || noteIds.has(note.id) ||
                    typeof note.title !== "string" || !note.title.trim() || note.title.length > 120 ||
                    typeof note.content !== "string" || note.content.length > 20000 ||
                    typeof note.updatedAt !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(note.updatedAt) ||
                    !Number.isFinite(Date.parse(note.updatedAt))) return false;
                noteIds.add(note.id);
                if (noteIds.size > 250) return false;
            }
        }
        return libraryBytes(notebooks) <= LIBRARY_LIMIT;
    }

    function validLibraryResponse(data) {
        return data && Number.isSafeInteger(data.revision) && data.revision >= 0 &&
            validNotebookCollection(data.notebooks);
    }

    function libraryNotes() {
        return noteLibrary.flatMap(notebook => notebook.notes.map(note => ({ notebook, note })));
    }

    function activeLibraryNote() {
        return libraryNotes().find(item => item.note.id === activeLibraryNoteId);
    }

    function setLibraryStatus(message, error = false) {
        libraryStatus.textContent = message;
        libraryStatus.classList.toggle("library-error", error);
        $("retryLibrarySave").disabled = !libraryLoaded || libraryConflict || !libraryDirty();
    }

    function acceptCloudLibrary(data) {
        clearTimeout(libraryTimer);
        libraryLoaded = validLibraryResponse(data);
        noteLibrary = libraryLoaded ? data.notebooks : [];
        libraryRevision = libraryLoaded ? data.revision : 0;
        libraryChanges = librarySavedChanges = 0;
        libraryConflict = false;
        activeLibraryNoteId = null;
        selectedLibraryNoteIds.clear();
        libraryNotebookSelect.value = "all";
        $("libraryNoteSearch").value = "";
        $("libraryNoteSort").value = "recent";
        setLibraryStatus(libraryLoaded ? "Saved to your account." : "Cloud notebooks unavailable. Quick Note still works. Reload cloud notes after checking the backend.", !libraryLoaded);
        renderNoteLibrary();
        showLibraryEditor();
    }

    function setNotesMode(mode) {
        const library = mode === "library";
        $("quickNotePanel").hidden = library;
        $("noteLibraryPanel").hidden = !library;
        $("quickNoteTab").setAttribute("aria-pressed", String(!library));
        $("noteLibraryTab").setAttribute("aria-pressed", String(library));
    }

    function renderNoteLibrary() {
        const selected = libraryNotebookSelect.value || "all";
        const opts = [["all", "All notebooks"], ...noteLibrary.map(n => [n.id, n.name])];
        libraryNotebookSelect.replaceChildren(...opts.map(([id, name]) => {
            const option = document.createElement("option");
            option.value = id; option.textContent = name;
            return option;
        }));
        libraryNotebookSelect.value = opts.some(([id]) => id === selected) ? selected : "all";
        const selectedNotebook = noteLibrary.find(n => n.id === libraryNotebookSelect.value);
        $("newNotebookBtn").disabled = !libraryLoaded;
        $("renameNotebookBtn").disabled = !libraryLoaded || !selectedNotebook;
        $("deleteNotebookBtn").disabled = !libraryLoaded || !selectedNotebook;
        $("newLibraryNoteBtn").disabled = !libraryLoaded || !selectedNotebook;
        $("libraryNoteSearch").disabled = !libraryLoaded;
        $("libraryNoteSort").disabled = !libraryLoaded;
        libraryNotebookSelect.disabled = !libraryLoaded;
        const all = libraryNotes();
        const liveIds = new Set(all.map(item => item.note.id));
        for (const id of selectedLibraryNoteIds) if (!liveIds.has(id)) selectedLibraryNoteIds.delete(id);
        $("librarySelectedCount").textContent = selectedLibraryNoteIds.size + " selected";
        $("exportSelectedLibraryNotes").disabled = !libraryLoaded || !selectedLibraryNoteIds.size;
        $("clearLibrarySelection").disabled = !selectedLibraryNoteIds.size;
        $("libraryNotebookCount").textContent = noteLibrary.length + " notebooks · " + all.length + " notes";
        const term = $("libraryNoteSearch").value.trim().toLowerCase();
        const filtered = all.filter(({notebook,note}) =>
            (libraryNotebookSelect.value === "all" || notebook.id === libraryNotebookSelect.value) &&
            (note.title + " " + note.content + " " + notebook.name).toLowerCase().includes(term));
        filtered.sort((a,b) => $("libraryNoteSort").value === "name" ?
            a.note.title.localeCompare(b.note.title) :
            b.note.updatedAt.localeCompare(a.note.updatedAt));
        const list = $("libraryNoteList");
        list.replaceChildren();
        if (!filtered.length) {
            const item = document.createElement("li");
            item.className = "library-empty";
            item.textContent = !libraryLoaded ? "Cloud notebooks not loaded." : !noteLibrary.length ?
                "Create a notebook to start writing." : !all.length ?
                "Select a notebook and add a note." : "No matching notes.";
            list.appendChild(item);
        }
        for (const {notebook,note} of filtered) {
            const item = document.createElement("li");
            item.className = "library-note-row";
            const check = document.createElement("input");
            check.type = "checkbox";
            check.checked = selectedLibraryNoteIds.has(note.id);
            check.setAttribute("aria-label", "Select " + note.title + " for PDF");
            check.addEventListener("change", () => {
                if (check.checked) selectedLibraryNoteIds.add(note.id);
                else selectedLibraryNoteIds.delete(note.id);
                $("librarySelectedCount").textContent = selectedLibraryNoteIds.size + " selected";
                $("exportSelectedLibraryNotes").disabled = !selectedLibraryNoteIds.size;
                $("clearLibrarySelection").disabled = !selectedLibraryNoteIds.size;
            });
            const button = document.createElement("button");
            button.type = "button";
            button.className = "library-note-link";
            button.setAttribute("aria-pressed", String(note.id === activeLibraryNoteId));
            const title = document.createElement("strong");
            title.textContent = note.title;
            const sub = document.createElement("span");
            sub.textContent = notebook.name + " · " + new Date(note.updatedAt).toLocaleDateString("en-IN");
            const preview = document.createElement("small");
            preview.textContent = note.content.trim().slice(0, 90) || "Empty note";
            button.append(title,sub,preview);
            button.addEventListener("click", () => {
                activeLibraryNoteId = note.id; renderNoteLibrary(); showLibraryEditor();
            });
            item.append(check,button);
            list.appendChild(item);
        }
    }

    function showLibraryEditor() {
        const active = activeLibraryNote();
        $("libraryEditor").hidden = !active;
        $("libraryEditorEmpty").hidden = Boolean(active);
        if (active) {
            $("libraryEditorNotebook").textContent = active.notebook.name;
            $("libraryNoteTitle").value = active.note.title;
            $("libraryNoteContent").value = active.note.content;
            updateLibraryWordCount();
        } else {
            $("libraryNoteTitle").value = "";
            $("libraryNoteContent").value = "";
        }
    }

    function updateLibraryWordCount() {
        const value = $("libraryNoteContent").value;
        const count = value.trim() ? value.trim().split(/\s+/).length : 0;
        $("libraryWordCount").textContent = count + " words · " + value.length + " / 20,000 characters";
    }

    function markLibraryDirty(immediate = false) {
        libraryChanges++;
        setLibraryStatus(libraryConflict ? "Conflict: download a backup of your draft, then reload cloud notes." : "Unsaved changes…", libraryConflict);
        clearTimeout(libraryTimer);
        if (!libraryConflict) {
            if (immediate) saveLibraryToBackend();
            else libraryTimer = setTimeout(saveLibraryToBackend, 700);
        }
    }

    function saveLibraryToBackend() {
        libraryQueue = libraryQueue.then(async () => {
            if (!token || ending || !libraryLoaded || libraryConflict) return false;
            if (!libraryDirty()) return true;
            if (!validNotebookCollection(noteLibrary)) {
                setLibraryStatus("Library limit reached. Export a backup, then remove some content. Changes are not saved.", true);
                return false;
            }
            const version = libraryChanges;
            const snapshot = JSON.parse(JSON.stringify(noteLibrary));
            const revision = libraryRevision;
            try {
                const response = await apiRequest("/notes/library", "PUT", { revision, notebooks: snapshot });
                if (!validLibraryResponse(response) || response.revision !== revision + 1) throw new Error("Invalid save response");
                libraryRevision = response.revision;
                librarySavedChanges = version;
                setLibraryStatus(libraryDirty() ? "Unsaved changes…" : "✓ Notes saved to your account.");
                return true;
            } catch (error) {
                if (!ending) {
                    libraryConflict = error.status === 409;
                    setLibraryStatus(libraryConflict ?
                        "Cloud notes changed on another device. Download a backup of your draft, then reload cloud notes." :
                        "Not saved. Check your connection and retry.", true);
                }
                return false;
            }
        });
        return libraryQueue;
    }

    async function flushLibrary() {
        clearTimeout(libraryTimer);
        await libraryQueue;
        if (!libraryLoaded) throw new Error("Cloud notebooks unavailable. Reload cloud notes first.");
        if (libraryDirty() && !await saveLibraryToBackend()) throw new Error("Notebook changes could not be saved.");
    }

    async function replaceLibraryOnServer(notebooks) {
        const response = await apiRequest("/notes/library", "PUT", { revision: libraryRevision, notebooks });
        if (!validLibraryResponse(response) || response.revision !== libraryRevision + 1) throw new Error("Invalid note library response");
        acceptCloudLibrary(response);
    }

    async function reloadLibrary() {
        if (libraryDirty() && !confirm("Reloading replaces unsaved local notebook changes. Download a backup first if you want to keep them. Continue?")) return;
        clearTimeout(libraryTimer);
        await libraryQueue;
        try {
            const response = await apiRequest("/notes/library");
            if (!validLibraryResponse(response)) throw new Error("Invalid notebook response");
            acceptCloudLibrary(response);
        } catch (error) {
            if (!ending) setLibraryStatus("Could not reload cloud notes. Your local draft has not been replaced.", true);
        }
    }

    function openNotebookDialog(mode) {
        if (!libraryLoaded || mutationBusy || ending) return;
        const notebook = noteLibrary.find(n => n.id === libraryNotebookSelect.value);
        if (mode === "rename" && !notebook) return;
        if (mode === "create" && noteLibrary.length >= 50) { showToast("Maximum 50 notebooks.", "error"); return; }
        notebookDialogMode = mode;
        $("notebookDialogHeading").textContent = mode === "rename" ? "Rename notebook" : "Create notebook";
        $("notebookNameInput").value = mode === "rename" ? notebook.name : "";
        $("notebookNameError").textContent = "";
        libraryDialog.showModal();
        $("notebookNameInput").focus();
    }

    function submitNotebook(event) {
        event.preventDefault();
        if (!libraryLoaded || mutationBusy || ending) return;
        const name = $("notebookNameInput").value.trim();
        const selected = noteLibrary.find(n => n.id === libraryNotebookSelect.value);
        if (!name || name.length > 80 || noteLibrary.some(n => n.name.toLowerCase() === name.toLowerCase() && (notebookDialogMode === "create" || n !== selected))) {
            $("notebookNameError").textContent = "Enter a unique notebook name (1–80 characters).";
            return;
        }
        if (notebookDialogMode === "rename") {
            if (!selected) return;
            const previousName = selected.name;
            selected.name = name;
            if (libraryBytes(noteLibrary) > LIBRARY_LIMIT) {
                selected.name = previousName;
                $("notebookNameError").textContent = "Library storage limit reached.";
                return;
            }
        } else {
            if (noteLibrary.length >= 50) return;
            const notebook = { id: newNoteId(), name, notes: [] };
            noteLibrary.push(notebook);
            if (libraryBytes(noteLibrary) > LIBRARY_LIMIT) {
                noteLibrary.pop();
                $("notebookNameError").textContent = "Library storage limit reached.";
                return;
            }
            // Render once to create the new option, then select it.
            renderNoteLibrary();
            libraryNotebookSelect.value = notebook.id;
            activeLibraryNoteId = null;
        }
        libraryDialog.close();
        renderNoteLibrary();
        showLibraryEditor();
        markLibraryDirty(true);
    }

    function addLibraryNote() {
        if (!libraryLoaded || mutationBusy || ending) return;
        const notebook = noteLibrary.find(n => n.id === libraryNotebookSelect.value);
        if (!notebook) { showToast("Choose a notebook first.", "info"); return; }
        if (libraryNotes().length >= 250) { showToast("Maximum 250 notes.", "error"); return; }
        const note = { id: newNoteId(), title: "Untitled note", content: "", updatedAt: new Date().toISOString() };
        notebook.notes.push(note);
        if (libraryBytes(noteLibrary) > LIBRARY_LIMIT) { notebook.notes.pop(); showToast("Library storage limit reached.", "error"); return; }
        activeLibraryNoteId = note.id;
        $("libraryNoteSearch").value = "";
        renderNoteLibrary();
        showLibraryEditor();
        $("libraryNoteTitle").focus();
        markLibraryDirty(true);
    }

    function editLibraryNote() {
        const active = activeLibraryNote();
        if (!active || !libraryLoaded || mutationBusy || ending) return;
        const old = { ...active.note };
        const title = $("libraryNoteTitle").value.trim() || "Untitled note";
        const content = $("libraryNoteContent").value;
        if (title === old.title && content === old.content) return;
        Object.assign(active.note, {title, content, updatedAt: new Date().toISOString()});
        if (!validNotebookCollection(noteLibrary)) {
            Object.assign(active.note, old);
            showLibraryEditor();
            showToast("Note or library storage limit reached.", "error");
            return;
        }
        updateLibraryWordCount();
        renderNoteLibrary();
        markLibraryDirty();
    }

    function deleteLibraryNote() {
        const active = activeLibraryNote();
        if (!active || !libraryLoaded || mutationBusy || ending ||
            !confirm("Delete this note permanently?")) return;
        active.notebook.notes = active.notebook.notes.filter(n => n.id !== active.note.id);
        activeLibraryNoteId = null;
        renderNoteLibrary(); showLibraryEditor(); markLibraryDirty(true);
    }

    function deleteNotebook() {
        const notebook = noteLibrary.find(n => n.id === libraryNotebookSelect.value);
        if (!notebook || !libraryLoaded || mutationBusy || ending ||
            !confirm("Delete this notebook and its " + notebook.notes.length + " notes permanently?")) return;
        noteLibrary = noteLibrary.filter(n => n.id !== notebook.id);
        libraryNotebookSelect.value = "all";
        if (!activeLibraryNote()) activeLibraryNoteId = null;
        renderNoteLibrary(); showLibraryEditor(); markLibraryDirty(true);
    }

    $("quickNoteTab").addEventListener("click", () => setNotesMode("quick"));
    $("noteLibraryTab").addEventListener("click", () => setNotesMode("library"));
    $("newNotebookBtn").addEventListener("click", () => openNotebookDialog("create"));
    $("renameNotebookBtn").addEventListener("click", () => openNotebookDialog("rename"));
    $("deleteNotebookBtn").addEventListener("click", deleteNotebook);
    $("newLibraryNoteBtn").addEventListener("click", addLibraryNote);
    $("deleteLibraryNoteBtn").addEventListener("click", deleteLibraryNote);
    $("notebookDialogClose").addEventListener("click", () => libraryDialog.close());
    $("notebookDialogCancel").addEventListener("click", () => libraryDialog.close());
    libraryForm.addEventListener("submit", submitNotebook);
    libraryNotebookSelect.addEventListener("change", () => {
        const active = activeLibraryNote();
        if (active && libraryNotebookSelect.value !== "all" && active.notebook.id !== libraryNotebookSelect.value) {
            activeLibraryNoteId = null; showLibraryEditor();
        }
        renderNoteLibrary();
    });
    $("libraryNoteSearch").addEventListener("input", renderNoteLibrary);
    $("libraryNoteSort").addEventListener("change", renderNoteLibrary);
    $("libraryNoteTitle").addEventListener("input", editLibraryNote);
    $("libraryNoteTitle").addEventListener("blur", () => {
        const active = activeLibraryNote();
        if (active) $("libraryNoteTitle").value = active.note.title;
    });
    $("libraryNoteContent").addEventListener("input", editLibraryNote);
    $("retryLibrarySave").addEventListener("click", () => saveLibraryToBackend());
    $("reloadLibraryBtn").addEventListener("click", runMutation(reloadLibrary));
    $("clearLibrarySelection").addEventListener("click", () => { selectedLibraryNoteIds.clear(); renderNoteLibrary(); });


    // =========================================
    // ACCOUNT-SPECIFIC POMODORO TIMER
    // =========================================
    const focusModes = ["focus", "short", "long"];
    const focusLabels = { focus: "Focus", short: "Short break", long: "Long break" };
    const defaultFocusSettings = { focus: 25, short: 5, long: 15 };
    const focusLimits = { focus: 90, short: 30, long: 60 };
    const focusModeButtons = { focus: $("focusModeFocus"), short: $("focusModeShort"), long: $("focusModeLong") };
    const focusSettingInputs = { focus: $("focusMinutesInput"), short: $("shortBreakInput"), long: $("longBreakInput") };
    let focusState = null;
    let focusTick = null;
    let statsDate = "";

    function focusStorageKey() {
        return currentUser ? "campushub_focus_v1:" + API + ":" + currentUser.id : null;
    }

    function validFocusSettings(settings) {
        return settings && focusModes.every(mode =>
            Number.isInteger(settings[mode]) && settings[mode] >= 1 && settings[mode] <= focusLimits[mode]);
    }

    function validFocusHistory(history) {
        if (!Array.isArray(history) || history.length > 200) return false;
        const ids = new Set();
        for (const item of history) {
            if (!item || !validUuid(item.id) || ids.has(item.id) ||
                typeof item.subject !== "string" || item.subject.length > 80 ||
                !Number.isInteger(item.minutes) || item.minutes < 1 || item.minutes > 90 ||
                !Number.isSafeInteger(item.completedAt) || item.completedAt < 0 ||
                item.completedAt > 8640000000000000) return false;
            ids.add(item.id);
        }
        return true;
    }

    function validFocusBackup(data) {
        return data && validFocusSettings(data.settings) && validFocusHistory(data.history);
    }

    function defaultFocusState(data = null) {
        const settings = validFocusBackup(data) ? { ...data.settings } : { ...defaultFocusSettings };
        return {
            settings,
            history: validFocusBackup(data) ? data.history.map(item => ({ ...item })) : [],
            mode: "focus", phase: "ready", remainingMs: settings.focus * 60000,
            durationMs: settings.focus * 60000, deadline: null, subject: "", rounds: 0, runId: null
        };
    }

    function validFocusState(state) {
        if (!validFocusBackup(state) || !focusModes.includes(state.mode) ||
            !["ready","running","paused","done"].includes(state.phase) ||
            typeof state.subject !== "string" || state.subject.length > 80 ||
            !Number.isInteger(state.rounds) || state.rounds < 0 || state.rounds > 4 ||
            state.durationMs !== state.settings[state.mode] * 60000 ||
            !Number.isSafeInteger(state.remainingMs) || state.remainingMs < 0 || state.remainingMs > state.durationMs)
            return false;
        const active = state.phase === "running" || state.phase === "paused";
        if ((active || state.phase === "done") && !validUuid(state.runId)) return false;
        if (state.phase === "running")
            return Number.isSafeInteger(state.deadline) && state.deadline > 0 && state.deadline <= 8640000000000000;
        if (state.deadline !== null) return false;
        if (state.phase === "done") return state.remainingMs === 0;
        if (state.phase === "ready") return state.runId === null && state.remainingMs === state.durationMs;
        return state.remainingMs > 0;
    }

    function readFocusState(raw) {
        try {
            const state = JSON.parse(raw || "null");
            return validFocusState(state) ? state : defaultFocusState();
        } catch { return defaultFocusState(); }
    }

    function persistFocusState() {
        const key = focusStorageKey();
        if (!key || !focusState || ending) return;
        try {
            localStorage.setItem(key, JSON.stringify(focusState));
            $("focusStorageNotice").textContent = "Timer and history are saved in this browser for your account. Backups include settings and completed focus history.";
        } catch {
            $("focusStorageNotice").textContent = "Browser storage is unavailable. Focus history and timer progress may be lost on refresh; download a backup to keep your completed history.";
        }
    }

    function stopFocusTick() {
        clearTimeout(focusTick);
        focusTick = null;
    }

    function resetFocusState(data = null) {
        stopFocusTick();
        focusState = defaultFocusState(data);
        persistFocusState();
        syncFocusInputs();
        renderFocusSummary();
        renderFocusTimer();
    }

    function loadFocusState() {
        stopFocusTick();
        try { focusState = readFocusState(localStorage.getItem(focusStorageKey())); }
        catch { focusState = defaultFocusState(); }
        persistFocusState();
        syncFocusInputs();
        renderFocusSummary();
        tickFocusTimer();
    }

    function clearFocusMemory() {
        stopFocusTick();
        focusState = null;
        $("focusSubject").value = "";
        $("focusHistoryList").replaceChildren();
        $("focusCountdown").textContent = "25:00";
    }

    function syncFocusInputs() {
        if (!focusState) return;
        $("focusSubject").value = focusState.subject;
        for (const mode of focusModes) focusSettingInputs[mode].value = String(focusState.settings[mode]);
    }

    function remainingFocusMs(now = Date.now()) {
        if (!focusState) return 0;
        return focusState.phase === "running" ?
            Math.max(0, Math.min(focusState.durationMs, focusState.deadline - now)) :
            focusState.remainingMs;
    }

    function timerLabel(ms) {
        const seconds = Math.max(0, Math.ceil(ms / 1000));
        return String(Math.floor(seconds / 60)).padStart(2,"0") + ":" + String(seconds % 60).padStart(2,"0");
    }

    function nextFocusMode() {
        if (!focusState || focusState.mode !== "focus") return "focus";
        return focusState.rounds === 4 ? "long" : "short";
    }

    function renderFocusTimer() {
        if (!focusState) return;
        const ms = remainingFocusMs();
        const running = focusState.phase === "running";
        const paused = focusState.phase === "paused";
        const done = focusState.phase === "done";
        const label = timerLabel(ms);
        const percent = 100 * (1 - ms / focusState.durationMs);
        $("focusCountdown").textContent = label;
        $("focusDial").style.background = "conic-gradient(var(--primary) " + percent.toFixed(2) + "%, var(--border) 0)";
        $("focusDial").setAttribute("aria-hidden","true");
        $("focusModeLabel").textContent = focusLabels[focusState.mode];
        const status = running ? "Timer running" : paused ? "Paused" :
            done ? (focusState.mode === "focus" ? "Focus complete. Take a break." : "Break complete. Ready to focus?") : "Ready to start";
        if ($("focusTimerStatus").textContent !== status) $("focusTimerStatus").textContent = status;
        $("focusMainBtn").textContent = running ? "Pause" : paused ? "Resume" :
            done ? "Start " + focusLabels[nextFocusMode()].toLowerCase() : "Start " + focusLabels[focusState.mode].toLowerCase();
        $("focusSubject").disabled = running || paused || focusState.mode !== "focus";
        $("focusApplySettings").disabled = running || paused;
        for (const mode of focusModes) {
            focusSettingInputs[mode].disabled = running || paused;
            focusModeButtons[mode].setAttribute("aria-pressed", String(focusState.mode === mode));
        }
        $("focusResetBtn").disabled = focusState.phase === "ready";
        $("focusDashboardStatus").textContent = running || paused ?
            focusLabels[focusState.mode] + " · " + label + (paused ? " paused" : " remaining") : "Start a focused study block";
        $("focusRounds").textContent = focusState.rounds + " / 4 rounds";
        for (let i = 1; i <= 4; i++) $("focusRound" + i).classList.toggle("is-filled", i <= focusState.rounds);
    }

    function renderFocusSummary() {
        if (!focusState) return;
        statsDate = getLocalDateString(new Date());
        const today = focusState.history.filter(record =>
            getLocalDateString(new Date(record.completedAt)) === statsDate);
        const minutes = today.reduce((sum, item) => sum + item.minutes, 0);
        $("focusTodayCount").textContent = String(today.length);
        $("focusTodayMinutes").textContent = String(minutes) + " min";
        $("focusHistoryCount").textContent = focusState.history.length + " saved";
        const rows = $("focusHistoryList");
        rows.replaceChildren();
        const latest = [...focusState.history].sort((a,b) => b.completedAt - a.completedAt).slice(0, 12);
        if (!latest.length) {
            const li = document.createElement("li");
            li.className = "focus-history-empty";
            li.textContent = "Completed focus sessions will appear here.";
            rows.append(li);
            return;
        }
        for (const item of latest) {
            const li = document.createElement("li");
            li.className = "focus-history-row";
            const details = document.createElement("div");
            const title = document.createElement("strong"); title.textContent = item.subject || "Focus session";
            const date = document.createElement("small");
            date.textContent = new Date(item.completedAt).toLocaleString("en-IN", {
                day:"numeric",month:"short",hour:"numeric",minute:"2-digit"
            });
            details.append(title,date);
            const duration = document.createElement("span"); duration.textContent = item.minutes + " min";
            li.append(details,duration);
            rows.append(li);
        }
    }

    function completeFocusTimer() {
        if (!focusState || focusState.phase !== "running") return;
        const completedAt = focusState.deadline;
        focusState.phase = "done";
        focusState.remainingMs = 0;
        focusState.deadline = null;
        if (focusState.mode === "focus") {
            if (!focusState.history.some(item => item.id === focusState.runId)) {
                focusState.history.push({
                    id: focusState.runId, subject: focusState.subject.trim(),
                    minutes: focusState.durationMs / 60000, completedAt
                });
                focusState.history = focusState.history.sort((a,b) => b.completedAt - a.completedAt).slice(0,200);
                focusState.rounds = focusState.rounds % 4 + 1;
            }
        } else if (focusState.mode === "long") {
            focusState.rounds = 0;
        }
        persistFocusState();
        renderFocusSummary();
        renderFocusTimer();
        showToast(focusState.mode === "focus" ? "Focus session complete! Time for a break." : "Break complete. Ready for your next focus session?", "success", 6000);
    }

    function tickFocusTimer() {
        stopFocusTick();
        if (!token || !currentUser || ending || !focusState) return;
        if (statsDate !== getLocalDateString(new Date())) renderFocusSummary();
        if (focusState.phase === "running" && remainingFocusMs() <= 0) {
            completeFocusTimer();
        } else {
            renderFocusTimer();
        }
        if (focusState.phase === "running") focusTick = setTimeout(tickFocusTimer, 1000);
    }

    function setFocusMode(mode) {
        focusState.mode = mode;
        focusState.phase = "ready";
        focusState.durationMs = focusState.settings[mode] * 60000;
        focusState.remainingMs = focusState.durationMs;
        focusState.deadline = null;
        focusState.runId = null;
        stopFocusTick();
    }

    function chooseFocusMode(mode) {
        if (!focusState || !token || ending || mutationBusy || mode === focusState.mode) return;
        tickFocusTimer();
        if (["running","paused"].includes(focusState.phase) &&
            !confirm("Switching modes discards the current unfinished timer. Continue?")) return;
        setFocusMode(mode);
        persistFocusState();
        renderFocusTimer();
    }

    function focusMainAction() {
        if (!focusState || !token || ending || mutationBusy) return;
        const wasRunning = focusState.phase === "running";
        tickFocusTimer();
        if (wasRunning && focusState.phase === "done") return;
        if (focusState.phase === "running") {
            focusState.remainingMs = remainingFocusMs();
            // A deadline reached exactly as Pause is clicked still counts only once.
            if (!focusState.remainingMs) { completeFocusTimer(); return; }
            focusState.deadline = null;
            focusState.phase = "paused";
        } else {
            if (focusState.phase === "done") setFocusMode(nextFocusMode());
            if (focusState.phase === "ready") focusState.runId = crypto.randomUUID();
            focusState.deadline = Date.now() + focusState.remainingMs;
            focusState.phase = "running";
        }
        persistFocusState();
        tickFocusTimer();
    }

    function resetFocusTimer() {
        if (!focusState || !token || ending || mutationBusy) return;
        tickFocusTimer();
        if (["running","paused"].includes(focusState.phase) &&
            !confirm("Reset this unfinished timer? Completed history will be kept.")) return;
        setFocusMode(focusState.mode);
        persistFocusState();
        renderFocusTimer();
    }

    function saveFocusSettings(event) {
        event.preventDefault();
        if (!focusState || !token || ending || mutationBusy || ["running","paused"].includes(focusState.phase)) return;
        const settings = Object.fromEntries(focusModes.map(mode => [mode, Number(focusSettingInputs[mode].value)]));
        if (!validFocusSettings(settings)) {
            showToast("Enter valid whole-minute durations.", "error");
            return;
        }
        focusState.settings = settings;
        setFocusMode(focusState.mode);
        persistFocusState();
        syncFocusInputs();
        renderFocusTimer();
        showToast("Focus durations saved.");
    }

    for (const mode of focusModes) focusModeButtons[mode].addEventListener("click", () => chooseFocusMode(mode));
    $("focusMainBtn").addEventListener("click", focusMainAction);
    $("focusResetBtn").addEventListener("click", resetFocusTimer);
    $("focusSettingsForm").addEventListener("submit", saveFocusSettings);
    $("focusSubject").addEventListener("input", () => {
        if (!focusState || !token || ending || mutationBusy || ["running","paused"].includes(focusState.phase)) return;
        focusState.subject = $("focusSubject").value.slice(0,80);
        persistFocusState();
    });
    window.addEventListener("storage", event => {
        if (!token || !currentUser || ending || !focusState || event.key !== focusStorageKey()) return;
        const next = readFocusState(event.newValue);
        // Re-read the latest storage value to avoid handling outdated queued events.
        try { focusState = readFocusState(localStorage.getItem(focusStorageKey())); }
        catch { focusState = next; }
        syncFocusInputs();
        renderFocusSummary();
        tickFocusTimer();
    });


    // =========================================
    // BACKUP MESSAGES
    // =========================================

    function showBackupMessage(
        message,
        type = ""
    ) {

        backupMessage.textContent = message;

        backupMessage.className = "backup-message";

        if (type) {

            backupMessage.classList.add(type);
        }
    }

    // =========================================
    // EXPORT ACCOUNT DATA
    // =========================================

    function exportData() {

        try {
            if (!libraryLoaded) {
                showBackupMessage("Cloud notebooks are not loaded. Reload them before exporting a complete backup.", "error");
                return;
            }

            const backup = {

                app: "CampusHub",

                version: 2,

                exportedAt: new Date().toISOString(),

                tasks,

                sessions,

                notes: notesArea.value,
                notebooks: noteLibrary,
                focus: focusState ? { settings: focusState.settings, history: focusState.history } : null

            };

            const blob = new Blob(

                [JSON.stringify(backup, null, 4)],

                {
                    type: "application/json"
                }

            );

            const url = URL.createObjectURL(blob);

            const link = document.createElement("a");

            link.href = url;

            link.download =
                `CampusHub_Backup_${getLocalDateString(new Date())}.json`;

            document.body.appendChild(link);

            link.click();

            link.remove();

            URL.revokeObjectURL(url);

            showBackupMessage(
                "✓ Backup downloaded successfully.",
                "success"
            );

            showToast(
                "Backup downloaded successfully."
            );

        } catch (error) {

            console.error("Backup export error:", error);

            showBackupMessage(
                "Unable to create your backup. Please try again.",
                "error"
            );

            showToast(
                "Could not create backup.",
                "error"
            );
        }
    }

    // =========================================
    // BACKUP VALIDATION
    // =========================================

    function validateBackup(data) {

        if (

            !data ||

            typeof data !== "object" ||

            Array.isArray(data) ||

            data.app !== "CampusHub" ||

            ![1, 2].includes(data.version)

        ) return false;

        if (

            !Array.isArray(data.tasks) ||

            !Array.isArray(data.sessions) ||

            typeof data.notes !== "string"

        ) return false;

        const validTasks = data.tasks.every(task => (

            task &&

            typeof task === "object" &&

            typeof task.name === "string" &&

            task.name.trim().length > 0 &&

            task.name.length <= 120 &&

            typeof task.completed === "boolean" &&
            (task.category == null || (typeof task.category === "string" && task.category.length <= 40)) &&
            (task.dueDate == null || task.dueDate === "" || isValidDate(task.dueDate)) &&
            (task.inProgress == null || typeof task.inProgress === "boolean")

        ));

        const validSessions = data.sessions.every(session => (

            session &&

            typeof session === "object" &&

            typeof session.subject === "string" &&

            session.subject.trim().length > 0 &&

            session.subject.length <= 80 &&

            typeof session.date === "string" &&

            isValidDate(session.date) &&

            typeof session.time === "string" &&

            /^([01]\d|2[0-3]):[0-5]\d$/.test(session.time) &&

            Number.isInteger(Number(session.duration)) &&

            Number(session.duration) > 0 &&

            typeof session.completed === "boolean"

        ));

        return validTasks && validSessions && (data.version === 1 || validNotebookCollection(data.notebooks)) &&
            (!Object.hasOwn(data, "focus") || data.focus === null || validFocusBackup(data.focus));
    }

    // =========================================
    // RESTORE BACKUP TO MYSQL
    // =========================================

    async function replaceBackendData(
        newTasks,
        newSessions,
        newNotes,
        newNotebooks
    ) {

        const [oldTasks, oldSessions] =
            await Promise.all([

                apiRequest("/tasks"),

                apiRequest("/sessions")

            ]);

        const createdTasks = [];
        requireCloudTasks(oldTasks);
        for (const task of newTasks) {
            const created = await apiRequest("/tasks", "POST", {
                name: task.name,
                completed: task.completed,
                priority: task.priority || "medium",
                ...taskExtras(task),
                preserveHistory: true,
                createdAt: taskTimestamp(task.createdAt),
                completedAt: task.completed ? taskTimestamp(task.completedAt) : null
            });
            createdTasks.push(normalizeTask(created));
        }

        const createdSessions = [];

        for (const session of newSessions) {

            const created = await apiRequest(

                "/sessions",

                "POST",

                {

                    subject: session.subject,

                    date: session.date,

                    time: session.time,

                    duration: Number(session.duration),

                    completed: session.completed

                }
            );

            createdSessions.push(
                normalizeSession(created)
            );
        }

        await apiRequest(
            "/notes",
            "PUT",
            { content: newNotes }
        );

        // Version 1 backups do not contain notebooks; leave those untouched.
        if (newNotebooks !== undefined) await replaceLibraryOnServer(newNotebooks);

        // Delete previous items after replacements exist.

        for (const task of oldTasks) {

            await apiRequest(
                taskDeleteEndpoint(task),
                "DELETE"
            );
        }

        for (const session of oldSessions) {

            await apiRequest(
                `/sessions/${session.id}`,
                "DELETE"
            );
        }

        return {

            tasks: createdTasks,

            sessions: createdSessions

        };
    }

    // =========================================
    // IMPORT ACCOUNT BACKUP
    // =========================================

    async function importData() {

        const file = importFileInput.files[0];

        if (!file) {

            showBackupMessage(
                "Please select a JSON backup file first.",
                "error"
            );

            showToast(
                "Select a backup file first.",
                "error"
            );

            return;
        }

        if (!file.name.toLowerCase().endsWith(".json")) {

            showBackupMessage(
                "Invalid file type. Please select a JSON backup.",
                "error"
            );

            showToast(
                "Please select a JSON file.",
                "error"
            );

            return;
        }

        try {

            const backup = JSON.parse(
                await file.text()
            );

            if (!validateBackup(backup)) {

                showBackupMessage(
                    "Invalid backup file. Your existing data has not been changed.",
                    "error"
                );

                showToast(
                    "Invalid backup. Existing data was not changed.",
                    "error"
                );

                importFileInput.value = "";

                return;
            }

            if (!confirm(

                (backup.version === 1
                    ? "This older backup replaces tasks, study sessions and Quick Note, but preserves your notebooks."
                    : "Restoring replaces tasks, study sessions, Quick Note and notebooks.") +
                (backup.focus ? " Focus settings and completed history will also be replaced; any active timer will reset." : " Existing focus history will be kept.") +
                " Download a backup first. A failed restore can leave partial changes. Continue?"

            )) {

                showBackupMessage(
                    "Restore cancelled."
                );

                importFileInput.value = "";

                return;
            }

            const restoredTasks = backup.tasks.map(task => ({

                ...task,

                priority: ["high", "medium", "low"].includes(task.priority)
                    ? task.priority
                    : "medium",

                createdAt: task.createdAt || null,

                completedAt: task.completed ? task.completedAt || null : null,
                ...taskExtras(task)

            }));

            const restoredSessions = backup.sessions.map(

                session => ({ ...session })

            );

            await flushNotesForBulk();

            const result = await replaceBackendData(

                restoredTasks,

                restoredSessions,

                backup.notes,
                backup.version === 2 ? backup.notebooks : undefined

            );

            tasks = result.tasks;

            sessions = result.sessions;

            if (backup.focus) resetFocusState(backup.focus);
            notesArea.value = backup.notes;

            lastSavedNote = backup.notes;
            updateNoteWordCount();

            updateTaskSyncNotice();

            displayTasks();

            displaySessions();

            saveMessage.textContent =
                "✓ Notes restored successfully.";

            showBackupMessage(
                "✓ Your CampusHub backup has been restored successfully.",
                "success"
            );

            showToast(
                "Backup restored successfully."
            );

            importFileInput.value = "";

        } catch (error) {

            console.error(
                "Backup import error:",
                error
            );

            if (
                token &&
                !ending &&
                notesArea.value === lastSavedNote && !libraryDirty()
            ) {

                try {

                    await loadApplicationData();

                } catch {}
            }

            showBackupMessage(
                "Restore failed. Some changes may have reached the server. Sign out and back in to refresh before retrying.",
                "error"
            );

            showToast(
                "Could not restore backup.",
                "error"
            );

            importFileInput.value = "";
        }
    }

    // =========================================
    // CLEAR CURRENT ACCOUNT DATA
    // =========================================

    async function clearAllData() {

        if (!confirm(

            "Are you sure you want to clear ALL your tasks, study sessions, notes and browser-local focus history? This action cannot be undone. Download a backup first if you want to keep your information."

        )) {

            showBackupMessage(
                "Clear data cancelled."
            );

            return;
        }

        try {

            await flushNotesForBulk();

            await replaceLibraryOnServer([]);

            const remoteTasks =
                await apiRequest("/tasks");

            const remoteSessions =
                await apiRequest("/sessions");

            requireCloudTasks(remoteTasks);
            for (const task of remoteTasks) {

                await apiRequest(
                    taskDeleteEndpoint(task),
                    "DELETE"
                );
            }

            for (const session of remoteSessions) {

                await apiRequest(
                    `/sessions/${session.id}`,
                    "DELETE"
                );
            }

            await apiRequest(
                "/notes",
                "PUT",
                { content: "" }
            );

            tasks = [];

            sessions = [];

            notesArea.value = "";

            lastSavedNote = "";
            updateNoteWordCount();
            resetFocusState();

            updateTaskSyncNotice();

            taskSearch.value = "";

            taskFilter.value = "all";

            taskPriorityFilter.value = "all";
            taskCategoryFilter.value = "all";
            taskDueFilter.value = "all";
            taskSort.value = "newest";

            saveMessage.textContent =
                "Your notes are saved automatically.";

            displayTasks();

            displaySessions();

            showBackupMessage(
                "✓ All tasks, study sessions and notes have been cleared.",
                "success"
            );

            showToast(
                "All CampusHub data cleared."
            );

        } catch (error) {

            console.error(
                "Clear data error:",
                error
            );

            if (
                token &&
                !ending &&
                notesArea.value === lastSavedNote && !libraryDirty()
            ) {

                try {

                    await loadApplicationData();

                } catch {}
            }

            showBackupMessage(
                "Clear failed. Some items may already be deleted. Sign out and back in to refresh before retrying.",
                "error"
            );

            showToast(
                "Unable to clear data.",
                "error"
            );
        }
    }

    // =========================================
    // DATE AND NAVIGATION
    // =========================================

    $("todayDate").textContent =
        new Date().toLocaleDateString(

            "en-IN",

            {

                weekday: "short",

                day: "numeric",

                month: "short",

                year: "numeric"

            }
        );

    setDateMinimum();

    // =========================================
    // STUDY CALENDAR
    // =========================================

    const calendarSection = $("calendar");
    const calendarFilterButtons = {
        all: $("calendarFilterAll"),
        task: $("calendarFilterTasks"),
        session: $("calendarFilterSessions")
    };
    let calendarSelected = getLocalDateString(new Date());
    let calendarMonth = calendarSelected.slice(0, 7);
    let calendarFilter = "all";

    function calendarDate(value) {
        const [year, month, day] = value.split("-").map(Number);
        return new Date(year, month - 1, day, 12);
    }

    function calendarMonthStart() {
        return calendarDate(calendarMonth + "-01");
    }

    function calendarItems() {
        const items = [
            ...tasks.filter(task => isValidDate(task.dueDate)).map(task => ({
                kind: "task", id: task.id, name: task.name, date: task.dueDate,
                completed: task.completed, category: task.category, priority: task.priority,
                status: taskStatusLabels[taskStatus(task)], overdue: taskDueState(task) === "overdue"
            })),
            ...sessions.filter(session => isValidDate(session.date)).map(session => ({
                kind: "session", id: session.id, name: session.subject, date: session.date,
                completed: session.completed, time: session.time, duration: session.duration,
                status: session.completed ? "Completed" : "Scheduled", overdue: false
            }))
        ];
        return items.sort((a, b) => a.date.localeCompare(b.date) ||
            Number(a.completed) - Number(b.completed) ||
            (a.kind !== b.kind ? (a.kind === "task" ? -1 : 1) : (a.time || "").localeCompare(b.time || "")) ||
            a.name.localeCompare(b.name));
    }

    function calendarNode(tag, className, value) {
        const el = document.createElement(tag);
        if (className) el.className = className;
        if (value !== undefined) el.textContent = value;
        return el;
    }

    function calendarSelectDate(date, focus = false) {
        if (!isValidDate(date)) return;
        calendarSelected = date;
        calendarMonth = date.slice(0, 7);
        renderCalendar(focus);
    }

    function changeCalendarMonth(delta) {
        const date = calendarMonthStart();
        date.setMonth(date.getMonth() + delta);
        if (date.getFullYear() < 1000 || date.getFullYear() > 9999) return;
        const month = getLocalDateString(date).slice(0, 7);
        if (month === getLocalDateString(new Date()).slice(0, 7)) {
            calendarSelectDate(getLocalDateString(new Date()));
        } else {
            calendarSelectDate(month + "-01");
        }
    }

    function calendarDateKey(event, date) {
        const moves = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
        if (!Object.hasOwn(moves, event.key)) return;
        event.preventDefault();
        const next = calendarDate(date);
        next.setDate(next.getDate() + moves[event.key]);
        calendarSelectDate(getLocalDateString(next), true);
    }

    function calendarEventClass(item) {
        return item.overdue ? "calendar-overdue-color" :
            item.kind === "task" ? "calendar-task-color" : "calendar-session-color";
    }

    function renderCalendarAgenda(items, today) {
        const dayItems = items.filter(item => item.date === calendarSelected);
        $("calendarAgendaTitle").textContent = calendarDate(calendarSelected).toLocaleDateString("en-IN", {
            weekday: "long", day: "numeric", month: "short"
        });
        $("calendarAgendaCount").textContent = dayItems.length + (dayItems.length === 1 ? " item" : " items");
        const list = $("calendarAgendaList");
        list.replaceChildren();
        if (!dayItems.length) {
            list.append(calendarNode("p", "calendar-empty", "No matching items for this date."));
        }
        for (const item of dayItems) {
            const row = calendarNode("article", "calendar-agenda-item " + (item.completed ? "calendar-item-done" : ""));
            const tag = calendarNode("span", "calendar-event-label " + calendarEventClass(item),
                item.kind === "task" ? (item.overdue ? "Overdue task" : "Task deadline") : "Study session");
            const title = calendarNode("h4", "", item.name);
            const meta = item.kind === "task" ? [
                item.priority + " priority", item.category, item.status
            ].filter(Boolean).join(" · ") : [
                formatTime(item.time), item.duration + " min", item.status
            ].join(" · ");
            const controls = calendarNode("div", "calendar-event-actions");
            const complete = calendarNode("button", "theme-toggle", item.completed ? "Reopen" : "Complete");
            complete.type = "button";
            complete.setAttribute("aria-label", (item.completed ? "Reopen " : "Complete ") + item.name);
            complete.addEventListener("click", () =>
                runMutation(item.kind === "task" ? toggleTask : toggleSession)(item.id)
            );
            const edit = calendarNode("button", "theme-toggle", "Edit");
            edit.type = "button";
            edit.setAttribute("aria-label", "Edit " + item.name);
            edit.addEventListener("click", () => {
                if (item.kind === "task") openTaskEditor(item.id);
                else runMutation(editSession)(item.id);
            });
            controls.append(complete, edit);
            row.append(tag, title, calendarNode("p", "calendar-event-meta", meta), controls);
            list.append(row);
        }
        const past = calendarSelected < today;
        $("calendarAddSession").disabled = past;
        $("calendarPastNotice").hidden = !past;
    }

    function renderCalendar(focus = false) {
        if (!token || !currentUser || ending || workspace.hidden) return;
        const today = getLocalDateString(new Date());
        const monthStart = calendarMonthStart();
        const allItems = calendarItems();
        const monthItems = allItems.filter(item => item.date.slice(0, 7) === calendarMonth);
        const visible = allItems.filter(item =>
            (calendarFilter === "all" || item.kind === calendarFilter) &&
            ($("calendarShowCompleted").checked || !item.completed)
        );
        $("calendarJumpDate").value = calendarSelected;
        $("calendarMonthTitle").textContent = monthStart.toLocaleDateString("en-IN", {month: "long", year: "numeric"});
        $("calendarMonthTasks").textContent = String(monthItems.filter(item => item.kind === "task").length);
        $("calendarMonthSessions").textContent = String(monthItems.filter(item => item.kind === "session").length);
        $("calendarMonthOverdue").textContent = String(monthItems.filter(item => item.overdue).length);
        $("calendarPrev").disabled = calendarMonth === "1000-01";
        $("calendarNext").disabled = calendarMonth === "9999-12";
        for (const [kind, button] of Object.entries(calendarFilterButtons)) {
            button.setAttribute("aria-pressed", String(calendarFilter === kind));
        }
        const undated = tasks.filter(task => !isValidDate(task.dueDate)).length;
        $("calendarUndatedNotice").hidden = !undated;
        $("calendarUndatedNotice").textContent = undated ?
            undated + (undated === 1 ? " task does" : " tasks do") + " not have a due date. Set deadlines in My Tasks to show them here." : "";

        const byDate = new Map();
        for (const item of visible) {
            if (!byDate.has(item.date)) byDate.set(item.date, []);
            byDate.get(item.date).push(item);
        }
        const first = new Date(monthStart.getTime());
        first.setDate(first.getDate() - (first.getDay() + 6) % 7);
        const grid = $("calendarDays");
        grid.replaceChildren();
        let selectedButton = null;
        for (let i = 0; i < 42; i++) {
            const date = new Date(first.getTime());
            date.setDate(first.getDate() + i);
            const key = getLocalDateString(date);
            const isCurrent = key.slice(0, 7) === calendarMonth;
            const isSelected = key === calendarSelected;
            const items = byDate.get(key) || [];
            const day = calendarNode("button", "calendar-day");
            day.type = "button";
            day.dataset.date = key;
            day.tabIndex = isSelected ? 0 : -1;
            day.disabled = !isValidDate(key);
            day.classList.toggle("calendar-outside", !isCurrent);
            day.classList.toggle("calendar-selected", isSelected);
            day.classList.toggle("calendar-is-today", key === today);
            day.setAttribute("aria-pressed", String(isSelected));
            if (key === today) day.setAttribute("aria-current", "date");
            day.setAttribute("aria-label", date.toLocaleDateString("en-IN", {
                weekday: "long", day: "numeric", month: "long", year: "numeric"
            }) + ", " + items.length + (items.length === 1 ? " item" : " items") +
                (items.some(item => item.overdue) ? ", overdue task" : ""));
            const top = calendarNode("span", "calendar-day-top");
            top.append(calendarNode("span", "calendar-day-number", String(date.getDate())));
            if (items.length) top.append(calendarNode("span", "calendar-day-count", String(items.length)));
            const events = calendarNode("span", "calendar-day-events");
            for (const item of items.slice(0, 2)) {
                const chip = calendarNode("span", "calendar-event-chip " + calendarEventClass(item) +
                    (item.completed ? " calendar-chip-done" : ""), item.name);
                events.append(chip);
            }
            if (items.length > 2) events.append(calendarNode("span", "calendar-more", "+" + (items.length - 2) + " more"));
            const dots = calendarNode("span", "calendar-mobile-dots");
            for (const kind of [...new Set(items.map(calendarEventClass))]) dots.append(calendarNode("i", "calendar-dot " + kind));
            day.append(top, events, dots);
            day.addEventListener("click", () => calendarSelectDate(key, true));
            day.addEventListener("keydown", event => calendarDateKey(event, key));
            grid.append(day);
            if (isSelected) selectedButton = day;
        }
        renderCalendarAgenda(visible, today);
        if (focus && selectedButton) selectedButton.focus({preventScroll: true});
    }

    function refreshVisibleCalendar() {
        if (!calendarSection.hidden && !workspace.hidden && token && !ending) renderCalendar();
    }

    function clearCalendarMemory() {
        $("calendarDays").replaceChildren();
        $("calendarAgendaList").replaceChildren();
        calendarSelected = getLocalDateString(new Date());
        calendarMonth = calendarSelected.slice(0, 7);
        calendarFilter = "all";
        $("calendarShowCompleted").checked = true;
    }

    $("calendarShowCompleted").checked = true;
    $("calendarPrev").addEventListener("click", () => changeCalendarMonth(-1));
    $("calendarNext").addEventListener("click", () => changeCalendarMonth(1));
    $("calendarToday").addEventListener("click", () => calendarSelectDate(getLocalDateString(new Date())));
    $("calendarJumpDate").addEventListener("change", () => {
        const date = $("calendarJumpDate").value;
        if (isValidDate(date)) calendarSelectDate(date);
        else $("calendarJumpDate").value = calendarSelected;
    });
    $("calendarShowCompleted").addEventListener("change", () => renderCalendar());
    for (const [kind, button] of Object.entries(calendarFilterButtons)) {
        button.addEventListener("click", () => {calendarFilter = kind; renderCalendar();});
    }
    $("calendarAddTask").addEventListener("click", () => {
        if (!token || ending || mutationBusy) return;
        navigateTo("tasks");
        taskDueDate.value = calendarSelected;
        taskInput.focus();
    });
    $("calendarAddSession").addEventListener("click", () => {
        if (!token || ending || mutationBusy || calendarSelected < getLocalDateString(new Date())) return;
        navigateTo("planner");
        setDateMinimum();
        $("studyDate").value = calendarSelected;
        $("subject").focus();
    });


    const viewNames = {
        dashboard: "Dashboard",
        analytics: "Analytics",
        tasks: "My Tasks",
        planner: "Study Planner",
        calendar: "Calendar",
        focus: "Focus Timer",
        notes: "My Notes",
        backup: "Backup & Restore"
    };

    function routeFromHash() {
        const name = location.hash.slice(1);
        return Object.hasOwn(viewNames, name) ? name : "dashboard";
    }

    function navigateTo(view, push = true, focus = false) {
        if (!Object.hasOwn(viewNames, view)) view = "dashboard";
        document.querySelectorAll("[data-view]").forEach(section => {
            section.hidden = section.dataset.view !== view;
        });
        document.querySelectorAll(".nav-link, .mobile-tabs a").forEach(link => {
            const active = link.getAttribute("href") === "#" + view;
            link.classList.toggle("active", active);
            if (active) link.setAttribute("aria-current", "page");
            else link.removeAttribute("aria-current");
        });
        if (view === "dashboard") updateNextSession();
        if (view === "tasks") displayTasks();
        if (view === "calendar") renderCalendar();
        if (view === "focus" || view === "dashboard") tickFocusTimer();
        $("pageTitle").textContent = viewNames[view];
        $("viewLabel").textContent = "Workspace / " + viewNames[view];
        if (push && location.hash !== "#" + view) {
            history.pushState(null, "", "#" + view);
        }
        closeSidebar();
        window.scrollTo({ top: 0, behavior: "instant" });
        if (focus) $("pageTitle").focus({ preventScroll: true });
    }

    document.querySelectorAll('a[href^="#"]').forEach(link => {
        const view = link.getAttribute("href").slice(1);
        if (!Object.hasOwn(viewNames, view)) return;
        link.addEventListener("click", event => {
            if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            if (token && !ending) navigateTo(view, true, true);
        });
    });
    window.addEventListener("hashchange", () => {
        if (token && !ending && !workspace.hidden) navigateTo(routeFromHash(), false);
    });

    // Search and jump to workspace pages (not private-content search).
    const pageSearchDialog = $("pageSearchDialog");
    const pageSearchInput = $("pageSearchInput");
    const pageLinks = [
        ["dashboard", "jumpDashboard", "home overview"],
        ["analytics", "jumpAnalytics", "reports progress statistics"],
        ["tasks", "jumpTasks", "todo assignments"],
        ["planner", "jumpPlanner", "study session schedule"],
        ["calendar", "jumpCalendar", "dates deadlines month timetable"],
        ["focus", "jumpFocus", "pomodoro countdown timer concentration break"],
        ["notes", "jumpNotes", "editor pdf notebook"],
        ["backup", "jumpBackup", "export import restore data"]
    ];
    function filterPageSearch() {
        const query = pageSearchInput.value.trim().toLowerCase();
        const matches = [];
        for (const [view, button, aliases] of pageLinks) {
            const matched = (viewNames[view] + " " + aliases).toLowerCase().includes(query);
            $(button).hidden = !matched;
            if (matched) matches.push(view);
        }
        $("pageSearchEmpty").hidden = matches.length > 0;
        return matches;
    }
    function openPageSearch() {
        if (!token || ending || mutationBusy || workspace.hidden ||
            pageSearchDialog.open || notificationDialog.open || $("notesPdfDialog").open || taskEditDialog.open || libraryDialog.open) return;
        pageSearchInput.value = "";
        filterPageSearch();
        pageSearchDialog.showModal();
        pageSearchInput.focus();
    }
    function jumpToPage(view) {
        pageSearchDialog.close();
        navigateTo(view, true, true);
    }
    $("openPageSearch").addEventListener("click", openPageSearch);
    $("closePageSearch").addEventListener("click", () => pageSearchDialog.close());
    pageSearchInput.addEventListener("input", filterPageSearch);
    pageSearchInput.addEventListener("keydown", event => {
        if (event.key === "Enter") {
            event.preventDefault();
            const first = filterPageSearch()[0];
            if (first) jumpToPage(first);
        }
    });
    for (const [view, button] of pageLinks) {
        $(button).addEventListener("click", () => jumpToPage(view));
    }
    document.addEventListener("keydown", event => {
        if ((event.ctrlKey || event.metaKey) && event.key?.toLowerCase() === "k" &&
            token && !ending && !workspace.hidden && !mutationBusy && !$("notesPdfDialog").open && !taskEditDialog.open && !libraryDialog.open) {
            event.preventDefault();
            openPageSearch();
        }
    });
    document.addEventListener("visibilitychange", () => {
        if (!document.hidden && token && !workspace.hidden) {
            updateNextSession();
            tickFocusTimer();
            checkReminderPopups();
            if (!mutationBusy && routeFromHash() === "tasks" && !taskEditDialog.open) displayTasks();
            if (!mutationBusy && routeFromHash() === "calendar" && !taskEditDialog.open) renderCalendar();
        }
    });

    // =========================================
    // CUSTOM NOTES PDF EXPORT (local print, no network)
    // =========================================
    function updateNoteWordCount() {
        const count = notesArea.value.trim() ? notesArea.value.trim().split(/\s+/).length : 0;
        $("noteWordCount").textContent = count + (count === 1 ? " word" : " words");
    }

    const pdfDialog = $("notesPdfDialog");
    let selectedNoteText = "";
    let entireNoteText = "";
    let printCleanup = null;

    function openNotePdf(title, content, selected = "", multiple = false) {
        if (!token || ending || !content.trim()) {
            showToast("Write or select non-empty notes before exporting.", "info");
            return;
        }
        entireNoteText = content;
        selectedNoteText = selected;
        $("pdfTitle").value = title.slice(0, 100) || "My study notes";
        $("pdfAllOption").textContent = multiple ? "All selected notes" : "Entire note";
        $("pdfSelectedOption").disabled = !selectedNoteText.trim();
        $("pdfScope").value = selectedNoteText.trim() ? "selected" : "all";
        $("pdfMessage").textContent = "";
        pdfDialog.showModal();
    }

    $("exportNotesPdf").addEventListener("click", () => {
        openNotePdf("My study notes", notesArea.value, notesArea.value.slice(notesArea.selectionStart, notesArea.selectionEnd));
    });
    $("exportLibraryNote").addEventListener("click", () => {
        const active = activeLibraryNote();
        const editor = $("libraryNoteContent");
        if (active) openNotePdf(active.note.title, editor.value, editor.value.slice(editor.selectionStart, editor.selectionEnd));
    });
    $("exportSelectedLibraryNotes").addEventListener("click", () => {
        const chosen = libraryNotes().filter(({note}) => selectedLibraryNoteIds.has(note.id));
        if (!chosen.length) return;
        const content = chosen.map(({notebook,note}) =>
            notebook.name + " / " + note.title + "\n\n" + (note.content || "(Empty note)")).join("\n\n" + "—".repeat(18) + "\n\n");
        openNotePdf("Selected study notes", content, "", true);
    });
    $("pdfClose").addEventListener("click", () => pdfDialog.close());
    $("pdfCancel").addEventListener("click", () => pdfDialog.close());
    pdfDialog.addEventListener("close", () => { selectedNoteText = ""; entireNoteText = ""; });

    $("notesPdfForm").addEventListener("submit", event => {
        event.preventDefault();
        if (!token || ending || printCleanup) return;
        const title = $("pdfTitle").value.trim();
        const content = $("pdfScope").value === "selected" ? selectedNoteText : entireNoteText;
        if (!title || !content.trim()) {
            $("pdfMessage").textContent = "Enter a title and select non-empty notes.";
            return;
        }
        const paper = $("pdfPaper").value === "Letter" ? "Letter" : "A4";
        const orientation = $("pdfOrientation").value === "landscape" ? "landscape" : "portrait";
        const fontSize = $("pdfTextSize").value === "14" ? "14pt" : "11pt";
        const article = document.createElement("article");
        article.id = "notesPrintDocument";
        const heading = document.createElement("h1");
        heading.textContent = title;
        article.append(heading);
        if ($("pdfIncludeDate").checked) {
            const date = document.createElement("p");
            date.className = "print-date";
            date.textContent = new Date().toLocaleDateString(undefined, { dateStyle: "long" });
            article.append(date);
        }
        const body = document.createElement("div");
        body.className = "print-note-body";
        body.textContent = content;
        body.style.fontSize = fontSize;
        article.append(body);
        const style = document.createElement("style");
        style.textContent = "@page { size: " + paper + " " + orientation + "; margin: 18mm; }";
        const previousTitle = document.title;
        document.title = title.replace(/[<>:"/\\|?*]/g, "-");
        document.head.append(style);
        document.body.append(article);
        document.body.classList.add("printing-notes");
        printCleanup = () => {
            document.body.classList.remove("printing-notes");
            article.remove();
            style.remove();
            document.title = previousTitle;
            printCleanup = null;
        };
        pdfDialog.close();
        try { window.print(); } catch {
            if (printCleanup) printCleanup();
            showToast("Could not open the print dialog. Please try again.", "error");
        }
    });
    window.addEventListener("afterprint", () => { if (printCleanup) printCleanup(); });

    // =========================================
    // EVENT LISTENERS
    // =========================================

    $("refreshCloudTasks").addEventListener("click", runMutation(refreshTasksFromCloud));
    $("refreshCalendarTasks").addEventListener("click", runMutation(refreshTasksFromCloud));

    taskForm.addEventListener(
        "submit",
        runMutation(addTask)
    );

    studyForm.addEventListener(
        "submit",
        runMutation(addStudySession)
    );

    taskSearch.addEventListener(
        "input",
        displayTasks
    );

    taskFilter.addEventListener(
        "change",
        displayTasks
    );

    taskPriorityFilter.addEventListener("change", displayTasks);
    taskCategoryChoice.addEventListener("change", () => {
        updateCustomCategoryField(taskCategoryChoice, "taskCustomCategoryField", taskCategory, true);
    });
    taskEditCategoryChoice.addEventListener("change", () => {
        $("taskEditCategoryError").hidden = true;
        updateCustomCategoryField(taskEditCategoryChoice, "taskEditCustomCategoryField", $("taskEditCategory"), true);
    });
    $("taskEditCategory").addEventListener("input", () => { $("taskEditCategoryError").hidden = true; });
    taskCategoryFilter.addEventListener("change", displayTasks);
    taskDueFilter.addEventListener("change", displayTasks);
    taskSort.addEventListener("change", displayTasks);
    $("resetTaskFilters").addEventListener("click", resetTaskFilters);
    $("taskListView").addEventListener("click", () => setTaskLayout("list"));
    $("taskBoardView").addEventListener("click", () => setTaskLayout("board"));
    $("taskEditForm").addEventListener("submit", saveTaskEdit);
    $("taskEditClose").addEventListener("click", () => taskEditDialog.close());
    $("taskEditCancel").addEventListener("click", () => taskEditDialog.close());
    taskEditDialog.addEventListener("close", () => { editingTaskId = null; });

    exportDataBtn.addEventListener(
        "click",
        exportData
    );

    importDataBtn.addEventListener(
        "click",
        runMutation(importData)
    );

    clearDataBtn.addEventListener(
        "click",
        runMutation(clearAllData)
    );

    // =========================================
    // APPLICATION INITIALIZATION
    // =========================================

    showAuthForm(false);

    try {

        const notice = sessionStorage.getItem(
            "campushub_auth_notice"
        );

        sessionStorage.removeItem(
            "campushub_auth_notice"
        );

        if (notice) {

            setAuthMessage(notice);
        }

    } catch {}

    renderBackendStatus();
    ensureBackendReady().catch(() => {});
    restoreSession();

});
