// Shows notifications. It keeps no pages, so nobody ever sees an old one.
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))
self.addEventListener('push', (e) => {
  let n = {}
  try { n = e.data.json() } catch { /* an empty message still has to show something */ }
  e.waitUntil(self.registration.showNotification(n.title || 'Something new', { body: n.body || '', tag: n.tag, icon: '/icon.svg', badge: '/icon.svg', data: { url: n.url || '/' }, vibrate: [200, 100, 200] }))
})
self.addEventListener('notificationclick', (e) => {
  e.notification.close()
  const url = new URL(e.notification.data.url, self.location.origin).href
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((all) => {
    const open = all.find((c) => c.url === url) || all.find((c) => new URL(c.url).pathname.split('/').slice(0, 3).join('/') === new URL(url).pathname.split('/').slice(0, 3).join('/'))
    return open ? open.focus().then((c) => (c.url === url ? c : c.navigate(url))) : self.clients.openWindow(url)
  }))
})
