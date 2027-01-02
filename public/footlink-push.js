// Only the fixed test marker changes behavior. Never display payload text,
// include account information or send a read receipt over the network.
self.addEventListener("push", event => {
  event.waitUntil((async () => {
    let test = false;
    try { test = event.data?.text() === "footlink:test:v1"; } catch { /* generic notification */ }
    await self.registration.showNotification("풋링크", {
      body: test ? "이 기기의 알림을 확인하는 테스트예요." : "새 알림이 있어요. 풋링크에서 확인해 주세요.",
      icon: "/motion/icon-192.png",
    });
    if (!test) return;
    // /account is outside this push-only worker's scope.
    const windows = await self.clients.matchAll({type:"window",includeUncontrolled:true});
    for (const client of windows) {
      const url = new URL(client.url);
      if (url.origin === self.location.origin && ["/account","/account/"].includes(url.pathname)) {
        client.postMessage("footlink:test:v1:displayed");
      }
    }
  })());
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  event.waitUntil(self.clients.openWindow("/notifications"));
});
