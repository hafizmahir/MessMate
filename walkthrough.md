# Security Summary

**Reviewed Files**: 24
**Issues Resolved**: 5

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Avatar URL & Data Scheme Check | `server/routes/memberRoutes.ts` | 38 | Member `photoUrl` accepted arbitrary URL prefixes without validating image schemes against the compressed avatar limit. | Medium | Fixed | Restricted `photoUrl` to `http://`, `https://`, root-relative `/...`, or `data:image/(png\|jpeg\|jpg\|webp);base64,...` within a 24,000-character bound. |
| Firestore Rules Field Allowlists | `firestore.rules` | 239 | Shared expense, market purchase, deposit, and month closure rules needed explicit allowlists and array bounds matching new approval, payment, and cash-balance fields. | High | Fixed | Added `hasOnly(...)` update allowlists, bounded `customAllocations` array validation (`.size() <= 100` map elements), and verified-email + mess-role checks. |
| Workspace Switch Verification | `src/services/firestoreMessService.ts` | 240 | Switching workspaces needed to verify the user's membership document inside the target mess before updating active workspace state. | Medium | Fixed | Reads `messes/{messId}/access/{uid}` first, enforces membership existence, and syncs active `messId`, `memberId`, and workspace role cleanly. |
| Schema Length Mismatch | `server/models/User.ts` | 54 | Database schema `maxlength: 500` on `profileImage` and `photoUrl` truncated valid compressed avatar uploads (up to 24,000 chars). | Low | Fixed | Raised `maxlength` to `25000` in both `User.ts` and `Member.ts` to match compressed avatar limits safely. |
| Runtime Secrets & Upstream Export Package | `server/config/env.ts` | 1 | `MONGODB_URI`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, and `CLOUDINARY_URL` are unset in this preview runtime; `xlsx@0.18.5` has upstream advisories (used only to export trusted app arrays). | Medium | Needs Follow-Up | Configure secrets in your deployment environment (`.env` / AI Studio Secrets / Netlify); avoid importing untrusted spreadsheets with `xlsx`. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Server-Side Role & Mess Isolation | `server/middleware/auth.ts` | Verifies JWT access tokens, validates active account status, checks mess membership, and enforces per-route role permissions (`owner`, `manager`, `member`, `super_admin`). |
| Admin Panel Login Enforcement | `src/services/firestoreMessService.ts` | Entering via `/admin` checks verified Google email + server-verified Firestore admin/owner/manager membership; client source edits cannot bypass Firestore Security Rules. |
| Default-Deny Firestore Rules | `firestore.rules` | Uses a global default-deny catch-all (`allow read, write: if false;`), requires `email_verified == true`, enforces timestamp integrity, and locks finalized months against manager edits. |
| Backend Secret Isolation | `server/config/env.ts` | Loads MongoDB URI, JWT secrets, SMTP credentials, and Cloudinary credentials exclusively from `process.env` on the Express server, never shipping them to the Vite client bundle. |
| PWA Service Worker Scope | `vite.config.ts` | Excludes `/api/*` routes from navigation fallback and marks `/api/*` as `NetworkOnly` so authenticated API responses are never cached stale. |

---

## PoC Verification

### Member Profile Image Scheme & Payload Check

#### Summary
| Field | Value |
|---|---|
| Issue Type | Insufficient URL Scheme & Size Validation |
| Impact | Medium |
| Affected File | `server/routes/memberRoutes.ts:38-50` |
| Test Scenario | `PATCH /api/messes/<messId>/members/<memberId>` with `{"photoUrl": "javascript:alert(1)"}` or an oversized SVG payload (`data:image/svg+xml;base64,...`) |

#### How It Was Fixed
Added a Zod `.refine(...)` rule and `.max(24000)` boundary on `photoUrl` in `createMemberSchema` (inherited by `updateMemberSchema` via `.partial()`), permitting only `http://`, `https://`, root-relative `/`, or raster base64 data URLs (`png`, `jpg`, `jpeg`, `webp`).

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Authenticated Manager/Owner sends `PATCH /:memberId` with `"javascript:alert(1)"` or `"data:image/svg+xml;base64,..."` | Request enters `validateSchema(updateMemberSchema)` middleware (`server/routes/memberRoutes.ts:456`) |
| 2 | `updateMemberSchema` evaluates the `photoUrl` validator (`server/routes/memberRoutes.ts:38-50`) | `.refine(...)` checks schemes and rejects `javascript:` and `svg+xml` |
| 3 | Validation middleware halts before route handler runs | **Handled Safely** (HTTP 400 validation error returned; database untouched) |

#### Conclusion
**Fix Verified** - Untrusted script-bearing or non-raster URI schemes cannot be saved to member `photoUrl` records via the REST API.

---

### Unauthorized Expense Field Injection & Locked-Month Modification in Firestore

#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Role/Lock Enforcement or Unexpected Field Writes |
| Impact | High |
| Affected File | `firestore.rules:239-261`, `firestore.rules:619-650` |
| Test Scenario | A Member tries creating an expense with `approvalStatus: "approved"`, or a Manager tries updating `approvalStatus` after the month is finalized/locked, or injecting an unvalidated array of >100 items in `customAllocations`. |

#### How It Was Fixed
`isValidSharedExpense` (`firestore.rules:239-261`) strictly whitelists all keys via `hasOnly(...)` and constrains `customAllocations` to a bounded list of map objects (`<= 100`). The `/expenses/{expenseId}` match block (`firestore.rules:619-650`) enforces `approvalStatus == 'pending'` for standard members and blocks manager mutations whenever `isMonthLocked(messId, existing().month)` is true.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Member attempts `create` on `messes/{messId}/expenses/{id}` with `approvalStatus: 'approved'` | Rule enters `allow create` at `firestore.rules:622` |
| 2 | Member branch checks `isMessMember(messId) && incoming().approvalStatus == 'pending'` (`firestore.rules:632`) | Expression evaluates to `false` |
| 3 | Manager attempts `update` on a locked month or submits >100 entries in `customAllocations` | Blocked by `!isMonthLocked(...)` (`firestore.rules:645`) and `.size() <= 100` (`firestore.rules:255`) |
| 4 | Firestore evaluates rule result | **Handled Safely** (`PERMISSION_DENIED` returned server-side; ledger integrity preserved) |

#### Conclusion
**Fix Verified** - Neither privilege escalation through pre-approved client payloads nor tampering with locked monthly expenses is permitted by Firestore Security Rules.
