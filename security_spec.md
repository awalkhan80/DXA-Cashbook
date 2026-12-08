# CashLedger Pro — Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Identity Isolation & Authenticated Access**: Every `/users/{userId}` document and `/users/{userId}/transactions/{transactionId}` document belongs strictly to `userId == request.auth.uid`, permitting either automatic anonymous sessions (`sign_in_provider == 'anonymous'`) or verified accounts (`email_verified == true`).
2. **Master Gate**: A transaction cannot exist or be read/written unless its parent `/users/{userId}` document exists and has `uid == request.auth.uid`.
3. **No PII Storage**: `/users/{userId}` stores only `uid`, `seededDefaultLedger`, `createdAt`, and `updatedAt` (zero email/phone/address fields).
4. **Immutable Ownership & Timestamps**: `ownerId`, `id`, `createdBy`, `timestamp`, and `createdAt` can never change after creation; `createdAt` and `updatedAt` must equal `request.time`.
5. **Terminal Reversal Lock**: Once a transaction reaches `status == 'reversed'`, no further updates are permitted (immutable audit record).
6. **Strict Schema & Bounded Sizes**: All strings have explicit `.size()` caps, IDs match `^[a-zA-Z0-9_\\-]+$`, dates match `^\\d{4}-\\d{2}-\\d{2}$`, arrays are bounded (`journalEntries <= 10`, `history <= 30`), and unknown shadow keys are rejected on both create and update.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Cross-User Create Spoof**: User B attempts to create `/users/userA/transactions/tx_1` with `ownerId: "userA"`. -> `PERMISSION_DENIED`.
2. **OwnerId Impersonation Inside Own Path**: User A creates `/users/userA/transactions/tx_1` with `ownerId: "userB"`. -> `PERMISSION_DENIED`.
3. **Unverified Password Account Bypass**: Non-anonymous user with `email_verified: false` tries to create or read `/users/userA/transactions/tx_1`. -> `PERMISSION_DENIED`.
4. **Shadow Ghost Field Injection**: User A creates transaction with valid fields plus `"isAdmin": true` or `"isVerified": true`. -> `PERMISSION_DENIED`.
5. **Path Variable ID Poisoning**: User A tries to create `/users/userA/transactions/bad..id$123` or 200-char ID. -> `PERMISSION_DENIED`.
6. **1MB Description / Denial-of-Wallet String Bomb**: User A submits `description` with 2,000 characters (`> 300`). -> `PERMISSION_DENIED`.
7. **Unbounded Array Bomb**: User A submits `journalEntries` with 25 items (`> 10`) or `history` with 50 items (`> 30`). -> `PERMISSION_DENIED`.
8. **Fake Client Timestamp**: User A creates transaction with `createdAt: Timestamp.fromDate(new Date('2020-01-01'))` instead of `serverTimestamp()`. -> `PERMISSION_DENIED`.
9. **Terminal State Resurrection**: User A attempts to update a `status: 'reversed'` transaction back to `status: 'posted'`. -> `PERMISSION_DENIED`.
10. **Immortal Field Mutation**: User A updates `ownerId`, `id`, or `createdAt` on an existing `posted` transaction. -> `PERMISSION_DENIED`.
11. **Seed Sentinel Reset**: User A updates `/users/userA` from `seededDefaultLedger: true` back to `false`. -> `PERMISSION_DENIED`.
12. **Blanket Collection Scraping / User Enumeration**: User A runs `getDocs(collection(db, 'users'))` or queries `/users/userB/transactions`. -> `PERMISSION_DENIED`.
