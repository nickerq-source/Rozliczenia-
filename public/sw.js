// Service Worker — odbiór powiadomień Web Push (PapiTrans)
importScripts("/notification-destination.js");

self.addEventListener("push", (event) => {
  let data = { title: "PapiTrans", body: "" };
  try {
    const parsed = event.data.json();
    if (parsed && typeof parsed === "object") data = parsed;
  } catch {
    data.body = event.data ? event.data.text() : "";
  }

  event.waitUntil(
    self.registration.showNotification(data.title || "PapiTrans", {
      body: data.body || "",
      icon: "/favicon.svg",
      badge: "/favicon.svg",
      data: { url: self.notificationDestination(data.url) || "/" },
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const path = self.notificationDestination(event.notification.data?.url) || "/";
  const url = new URL(path, self.location.origin).href;

  event.waitUntil(
    clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const client of list) {
        if (client.url === url && "focus" in client) return client.focus();
      }
      return clients.openWindow(url);
    })
  );
});
