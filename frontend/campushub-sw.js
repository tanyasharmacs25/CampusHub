/* CampusHub push-only service worker. No caching or access tokens. */
self.addEventListener("install", event => {
    event.waitUntil(self.skipWaiting());
});
self.addEventListener("activate", event => {
    event.waitUntil(self.clients.claim());
});
self.addEventListener("push", event => {
    // Keep private task titles, email addresses and other details off the lock screen.
    // Use fixed text and a fixed destination, rather than trusting payload content.
    event.waitUntil(self.registration.showNotification("CampusHub Reminder", {
        body: "You have an upcoming activity. Open CampusHub to view your planner.",
        silent: true,
        data: { url: self.registration.scope }
    }));
});
self.addEventListener("notificationclick", event => {
    event.notification.close();
    event.waitUntil((async () => {
        const destination = new URL(self.registration.scope);
        const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
        for (const client of windows) {
            const url = new URL(client.url);
            if (url.origin === destination.origin && url.pathname.startsWith(destination.pathname)) {
                if ("focus" in client) return client.focus();
            }
        }
        if (self.clients.openWindow) await self.clients.openWindow(destination.href);
    })());
});
