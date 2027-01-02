// Push only. Never read a payload or expose account data on the lock screen.
self.addEventListener("push", event => {
  event.waitUntil(self.registration.showNotification("풋링크", {
    body: "새 알림이 있어요. 풋링크에서 확인해 주세요.",
    icon: "/footlink-192-v4.png",
  }));
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  event.waitUntil(self.clients.openWindow("/notifications"));
});
