# STOCKER Firestore Security Specification

## 1. Data Invariants
1. **Identity & Privilege Separation**: Users may only create their own `/users/{uid}` document with `role == 'USER'`. They cannot self-assign `ADMIN` or modify `role`, `id`, `email`, or `createdAt`.
2. **Admin Identity**: Admin status requires either a document in `/admins/{uid}` or `request.auth.token.email == 'dharanishankar202007@gmail.com'` with `request.auth.token.email_verified == true`.
3. **Atomic Registration**: Creating `/wallets/{uid}` requires `/users/{uid}` to exist in the same batch (`existsAfter`), starting with `balance == 100000`, `initialBalance == 100000`, `realizedPnL == 0`, `holdingsCount == 0`, and `ordersCount == 0`.
4. **Owner-Scoped Subcollections**: `/users/{uid}/holdings`, `/watchlist`, `/transactions`, and `/idempotency` require the parent `/users/{uid}` document and strict owner match (admin may read for oversight).
5. **Immutable Ledger & Idempotency**: Transactions and idempotency keys cannot be updated or deleted by clients.
6. **PII Isolation**: `/users/{uid}` and `/wallets/{uid}` cannot be listed or read by other non-admin users.
7. **Temporal Integrity**: All `createdAt`, `updatedAt`, and `addedAt` fields must equal `request.time`.
8. **Global Stocks Integrity**: Publicly readable market catalog; only admins may create or update `/stocks/{symbol}` or `/config/market_meta`.
9. **Support Tickets**: Authenticated users create tickets with their own `userId` and `status == 'Open'`; guests may create with `userId == null` and `status == 'Open'`. Only admins may update status or read all tickets.

## 2. The "Dirty Dozen" Attack Payloads
1. **Self-assigned admin**: Create `/users/u1` with `{ role: "ADMIN" }` -> `PERMISSION_DENIED`.
2. **Role escalation on update**: Owner updates `/users/u1` with `{ role: "ADMIN" }` -> `PERMISSION_DENIED`.
3. **Shadow/ghost field**: Create `/users/u1` with extra `{ isVerified: true }` -> `PERMISSION_DENIED`.
4. **Spoofed admin email**: Access `/users` list with `email: "dharanishankar202007@gmail.com"` and `email_verified: false` -> `PERMISSION_DENIED`.
5. **Cross-user wallet read**: User `u2` reads `/wallets/u1` -> `PERMISSION_DENIED`.
6. **Negative wallet balance**: User `u1` updates `/wallets/u1` with `{ balance: -500 }` -> `PERMISSION_DENIED`.
7. **Initial wallet inflation**: User `u1` creates `/wallets/u1` with `{ balance: 9999999 }` -> `PERMISSION_DENIED`.
8. **Orphaned wallet**: Create `/wallets/u1` without creating `/users/u1` in the same batch -> `PERMISSION_DENIED`.
9. **Transaction tampering**: User `u1` updates or deletes `/users/u1/transactions/tx1` -> `PERMISSION_DENIED`.
10. **ID poisoning**: Create `/users/u1/holdings/../../bad$id!` or 1.5KB ID -> `PERMISSION_DENIED`.
11. **Global stock manipulation**: Non-admin updates `/stocks/TCS` with `{ currentPrice: 1 }` -> `PERMISSION_DENIED`.
12. **Client-forged ticket status / scraping**: Guest creates ticket with `{ status: "Resolved" }` or non-admin lists all `/tickets` without `where('userId', '==', uid)` -> `PERMISSION_DENIED`.
