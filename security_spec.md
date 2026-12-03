# MessMate Security Specification & Invariants

## 1. Core Data Invariants
1. **Master Gate Membership**: Every sub-resource under `/messes/{messId}/...` requires verified authentication (`request.auth.token.email_verified == true`) and active membership in `/messes/{messId}/access/{request.auth.uid}`.
2. **RBAC Role Integrity**: Users cannot self-assign `admin` or `manager` roles on `/users/{userId}` or `/messes/{messId}/access/{uid}` when joining an existing mess; only the mess owner (`ownerUid`) or an existing mess admin can promote roles.
3. **PII Isolation**: Sensitive contact details (`email`, `phone`, `address`, `emergencyContact`) live exclusively in `/users/{userId}/private/info` and `/messes/{messId}/members/{memberId}/private/contact`, never readable via blanket signed-in queries.
4. **Financial History Preservation**: Member financial records (`meals`, `deposits`, `marketPurchases`, `expenses`) and member profiles (`members`) enforce non-destructive deactivation (`status: 'inactive'`) rather than permanent member deletion when financial history exists.
5. **Finalized Record Locking**: Meal records with `isLocked == true` or inside a locked `monthClosures/{month}` cannot be edited or deleted by non-admin members; only Mess Admin may unlock or adjust.
6. **Temporal & Immutable Field Integrity**: `createdAt` must equal `request.time` on creation and remain immutable on update; `updatedAt` must equal `request.time` on updates; `messId`, `createdByUid`, `enteredByUid`, and `ownerUid` cannot be spoofed or reassigned.
7. **Strict Key & Size Boundaries**: All writes validate `keys().hasAll(...)` and `keys().hasOnly(...)` on create, `affectedKeys().hasOnly(...)` on update, and enforce `is string && .size() <= MAX` on every string field.

## 2. Dirty Dozen Adversarial Payloads
1. **Unverified Email Spoof**: Write to `/messes/m1/meals/meal1` with `email_verified: false` -> `PERMISSION_DENIED`.
2. **Self-Assigned Admin Privilege Escalation**: Create `/users/u2` with `role: 'admin'` where `u2` is not bootstrapped admin -> `PERMISSION_DENIED`.
3. **Access Join Role Escalation**: Create `/messes/m1/access/u2` with `role: 'manager'` when `u2 != ownerUid` -> `PERMISSION_DENIED`.
4. **Cross-Mess Data Read**: User belonging to `m1` attempts `get` or `list` on `/messes/m2/deposits` -> `PERMISSION_DENIED`.
5. **PII Scraping**: Non-manager member attempts `list` on `/messes/m1/members/mem1/private` or `get` on another member's private contact -> `PERMISSION_DENIED`.
6. **Shadow Field Injection**: Create `/messes/m1/deposits/d1` including ghost field `isVerified: true` -> `PERMISSION_DENIED`.
7. **ID Poisoning**: Create `/messes/m1/meals/bad$id*with!junk` violating `^[a-zA-Z0-9_-]+$` -> `PERMISSION_DENIED`.
8. **Locked Meal Tampering**: Non-admin manager attempts update on a locked `MealEntry` (`existing().isLocked == true`) -> `PERMISSION_DENIED`.
9. **Client Timestamp Forgery**: Create `/messes/m1/marketPurchases/p1` with `createdAt: "2020-01-01T00:00:00Z"` instead of `request.time` -> `PERMISSION_DENIED`.
10. **Immutable Owner Reassignment**: Update `/messes/m1` attempting to mutate `ownerUid` -> `PERMISSION_DENIED`.
11. **Member Expense Self-Approval**: Regular member attempts to create `SharedExpense` with `approvalStatus: 'approved'` or update `approvalStatus` -> `PERMISSION_DENIED`.
12. **Member Hard-Delete Bypass**: Regular member or non-admin attempts `delete` on `/messes/m1/members/mem1` -> `PERMISSION_DENIED`.
