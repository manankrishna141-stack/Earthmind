# EarthMind Security Specification (Payload-First TDD)

## 1. Data Invariants
1. Every `/farmers/{farmerId}` profile document must have `farmerId == request.auth.uid`, `uid == request.auth.uid`, verified email (`email_verified == true`), and strict server timestamps (`request.time`).
2. A farmer can never read, list, update, or delete another farmer's profile, conversations, or messages.
3. No unauthenticated access is permitted to any farmer collection. Default-deny catch-all denies every unmatched path.
4. No shadow/ghost fields are allowed on create (`hasOnly`) or update (`affectedKeys().hasOnly(...)`).
5. Every string and list has explicit upper bounds to prevent resource exhaustion attacks.
6. Immutable ownership and identity fields (`uid`, `ownerId`, `id`, `role`, `createdAt`) cannot be altered after creation.
7. Messages never store raw base64 image blobs; only `hasImage: boolean` and short `imageLabel` metadata.

## 2. The "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. **Cross-user profile read**: User B attempts `GET /farmers/userA`.
2. **Cross-user profile write**: User B attempts `CREATE /farmers/userA` with `uid: "userB"`.
3. **UID spoofing on create**: User A attempts `CREATE /farmers/userA` with `uid: "userB"`.
4. **Shadow field injection**: User A sends `CREATE /farmers/userA` with extra `isAdmin: true`.
5. **Unverified email write**: Unverified token (`email_verified: false`) attempts `CREATE /farmers/userA`.
6. **ID poisoning**: User A attempts `CREATE /farmers/userA/conversations/bad$id!...` with invalid characters.
7. **Forged timestamp**: User A sends `createdAt: "2020-01-01T00:00:00Z"` instead of `request.time`.
8. **Immutable field mutation**: User A attempts `UPDATE /farmers/userA` changing `uid` or `createdAt`.
9. **Oversized string poisoning**: User A sends `name` with 500 characters (`> 100`) or `text` with 15000 characters (`> 8000`).
10. **Invalid enum value**: User A sends `irrigationMethod: "nuclear"` or `role: "system"`.
11. **Orphaned subcollection write**: User A attempts `CREATE /farmers/userA/conversations/c1` before `/farmers/userA` exists.
12. **Blanket list scraping**: User B attempts `LIST /farmers` or `LIST /farmers/userA/conversations`.
