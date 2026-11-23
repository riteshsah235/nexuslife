// No cache storage, request interception, API caching or offline private data.
// This worker only enables the application lifecycle. All content uses normal
// network requests and authentication. It does not run scheduled background work.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
