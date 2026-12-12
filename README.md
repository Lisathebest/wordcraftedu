# Vocabulary Builder

A local-first vocabulary crafting game for grades 5–9. Combine words in meaningful sentences, discover recipes, and grow a cozy campus world.

## Run locally

1. Install dependencies with `pnpm install`.
2. Run `pnpm dev` and open `http://localhost:8000` (or use the local browser shortcut).

PocketBay classroom URL: https://wordcraft-classroom.pocketbay.app

The Chinese learner page is available at `/zh`. It uses the independent Level 1–3 noun bank, a 5/10/15-word goal, browser speech playback, and a Chinese Reference Sheet that supports beginner word-block practice or independent English sentence writing. Missing local art safely uses the pencil placeholder while the generated noun illustrations are being added.

No API key is required. Evaluation continues in clearly marked rules-only mode when the optional semantic evaluator is unavailable. For English AI sentence checks, set `DEEPSEEK_API_KEY` (or another configured text provider). Chinese learner scaffold generation and sentence checks use the separate `DEEPSEEK_CHINESE_API_KEY`, allowing Chinese usage to be tracked independently; configure it in Vercel Environment Variables or server-side `.env.local`. Both DeepSeek keys default to `deepseek-chat` at `https://api.deepseek.com`. For live illustration generation, set `SWY_IMAGE_API_KEY` in Vercel Environment Variables (or server-side `.env.local`). The image route calls `https://aiapi.swy168.com/v1/images/generations` with `gpt-image-2`. Never put keys in client-side code. Run `pnpm test` for the automated test suite and `pnpm build` for a production check.

The teacher setup includes a word studio: upload CSV/TXT/JSON or paste one word per line, optionally adding a meaning or translation in any language, then generate a friendly pencil-and-dot-eyes illustration. The house style is fixed in a server-side prompt; reference pixels are not sent to the image model, so their objects and labels cannot bleed into a new word. A neutral pencil placeholder is shown until an image is generated, so one word never inherits another word's artwork.

The word studio can generate all missing illustrations as a batch, with up to three image requests running at once. The studio shows an upfront estimate based on up to one minute per image, then keeps updating the finish time while each completed image is saved immediately. Failed words do not stop the rest of the queue. Teachers can opt into a browser notification when the batch is ready; keep the tab open while it runs because closing the tab stops the in-browser queue.

In a match, select any number of words in your current hand (up to four) and use every selected word in one sentence. The campus map shows illustrated buildings, while the Campus discovery log lists sequential tier-gated formulas and shows when a word pair is ready to build. Tier 2 opens only after every Tier 1 formula is built; built formulas turn green. Ability floors can preview a draw, protect an attempt, swap a word, or share familiarity with another local player. When the timer ends, the highest World score wins; solo rounds also show a review list. Voice → text uses the browser's speech-recognition API and automatically reconnects when a browser ends an idle session; the transcript is written into the sentence box for editing. If the browser asks for microphone access, allow it for the local site. Some embedded browsers do not expose a microphone, in which case the game explains the limitation and typed input remains available.

In team rotation, the sentence area offers either an AI check or a table approval. Table approval skips the AI request while still recording a normal valid turn, awarding points, and rotating to the next teammate.

Teachers can click **Get student link** beneath **Start vocabulary round**. The link carries the selected level, optional topic focus, duration, and imported words; students open it directly or choose **Student Table** and paste it. Each student starts an independent table, so no student account or shared login is needed. The setup offers three language levels — Starter, Developing, and Stretch — plus a Mix option; topic filtering is tucked into **Advanced options** for teachers using the initial Wordcraft word bank.

Teachers can create a folder for each class, choose words from the built-in Wordcraft word bank or **My imported words**, and save the set for later. Active folders can be exported as JSON or CSV and imported on another device. A folder round uses only the words selected in that folder; when no folder is active, the starter/testing bank is used and teacher words stay out of the pool.

## Teacher accounts and cloud storage

Teachers sign up with an email, password and the grades they teach. To enable immediate signup without a verification email, turn off **Confirm email** in Supabase Authentication → Sign In / Providers → Email. An unverified address does not prove ownership; configure and test the administrator-assisted recovery described below before relying on it for password resets.

Connect a Supabase project to the Vercel project (the Vercel Marketplace integration can add the environment variables). Set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` to the project's URL and publishable key. Do not place a Supabase secret/service-role key in a public environment variable. In Supabase SQL Editor, apply `supabase/migrations/202612090001_teacher_studio.sql` and then `supabase/migrations/202612090002_illustration_quota.sql`. These create the teacher library and row-level policies, and the quota functions used by the image routes.

Create a **public** Vercel Blob store and connect it to this Vercel project. Vercel supplies `BLOB_READ_WRITE_TOKEN` as a server-side environment variable; for local development pull the project environment securely with the Vercel CLI. Keep the existing `SWY_IMAGE_API_KEY` on the server. Redeploy after setting environment variables. Student links use public image URLs, so anyone who has an image URL can view the image.

The app prompts each teacher before importing an old browser library. Local copies are not deleted; expired or browser-blocked old image links remain in the imported library and are identified so they can be redrawn. New illustrations are only reported as generated once the image is saved to Blob. Cloud library saves use revision checks to prevent one browser overwriting changes made in another; when there is a conflict, preserve unsaved work and reload before editing again. Game progress and settings stay on the device and are scoped to the account.

Teacher libraries save automatically to Supabase. The compact **Library backup** menu is optional: it exports all custom words and class folders as JSON, and restoring a backup requires confirmation before replacing the current library. This differs from the word studio's ordinary import, which adds words, and the class folder importer, which imports one folder. Backup JSON references Blob image URLs rather than embedding the image bytes.

To limit consumption of the paid image API and Blob, the default quota is 20 generated illustrations per teacher and 100 per site per UTC day; migration uploads have separate limits of 100 and 500. Attempts that fail after a quota check still count. An administrator can change the values in `wordcraft_private.illustration_quota_settings` and `wordcraft_private.migration_quota_settings` using the Supabase SQL editor. These protections are not a complete defense against abuse of public signup, so monitor provider and Vercel usage. The limits are per project, not per Vercel deployment.

### Administrator-assisted password recovery

A teacher's email is not verified during registration, so the administrator must independently confirm the teacher's identity before resetting a password. To enable the recovery page, set `WORDCRAFT_SITE_ORIGIN` to the exact HTTPS site origin, `WORDCRAFT_ADMIN_USER_ID` to the trusted administrator's Supabase Auth user ID, and `SUPABASE_SECRET_KEY` to a server-only Supabase secret key. The administrator signs into Wordcraft and opens `/admin/recovery`; the page creates a single-use recovery link that the administrator must privately give to the teacher. The teacher opens the link and sets a new password. Never put the secret key or a recovery link in public client code, logs, or chat. Recovery requires no SMTP. Password resets revoke refresh sessions, but previously issued access tokens can remain valid until expiry. The recovery flow requires real-service testing before production use.

## Website feedback

The English and Chinese feedback panels use a native form rather than loading an external questionnaire. Apply `supabase/migrations/202612130001_feedback.sql` in the existing Supabase project's SQL Editor before deploying this feature. No additional environment variable or service-role key is needed.

To read submissions, open the project in Supabase, choose **Table Editor**, select the **public** schema, and open **feedback_submissions**. The table includes the message, optional contact information, submission time, page and language. Application users cannot read, edit or delete feedback. The narrow `submit_feedback` function accepts guest or signed-in submissions, uses retry IDs to prevent duplicate saves, and limits submissions to five per teacher or guest identifier and 200 per project per UTC day. Guest identifiers can be cleared or replaced, so the global database limit is the final cap. The form only confirms success after the database accepts a submission; failed drafts stay in the current page for retry.
