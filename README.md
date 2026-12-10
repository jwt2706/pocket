
<p align="center">
  <img src="public/logo.svg" alt="Pocket logo" width="160" height="160">
</p>

<h1 align="center">Pocket</h1>

<p align="center">
  <a href="https://github.com/jwt2706/pocket/actions/workflows/ci.yml"><img src="https://github.com/jwt2706/pocket/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI Status"></a>
  <a href="https://github.com/jwt2706/pocket/actions/workflows/release.yml"><img src="https://github.com/jwt2706/pocket/actions/workflows/release.yml/badge.svg?branch=main" alt="Build Status"></a>
  <a href="https://github.com/jwt2706/pocket/tags"><img src="https://img.shields.io/github/v/tag/jwt2706/pocket?label=Latest%20version" alt="Latest Version Status"></a>
</p>

Pocket keeps tasks, notes, and little projects together in one simple place. Your data stays on your device by default and connect your own Firebase project when you want to sync between devices.

## What it does

- Capture tasks and notes in one place, then group them into projects.
- Give tasks due dates, times, priorities, subtasks, and progress.
- Reorder tasks by hand, or use **Auto order** to sort by due date and priority.
- Write notes in a Markdown editor.
- See completed tasks and archived notes separately.
- Turn on task reminders and on-device voice input in Settings.
- Customize the look with dark mode, accent colors, and your preferred time format.
- Sync your items across devices with your own Firebase project (optional).

## How to use Pocket

1. Add an item from the field at the bottom of the screen. Quick add starts in task mode; use the item-type button to switch to a note. You can also start the text with `note:` to make a note.
2. Select an item to edit its title and details. For tasks, set a due date, time, priority, subtasks, and progress. For notes, write and format content with Markdown.
3. Use **All**, **Tasks**, or **Notes** in the sidebar to filter your items. Create a project in the sidebar and assign items to it from the editor.
4. Mark tasks complete with their checkbox. Drag a task’s grip to set a custom order, or choose **Auto order** to sort tasks by due date and priority.
5. Find completed tasks and archived notes in their respective tabs. Adjust appearance, reminders, voice input, and Firebase Sync from **Settings**.

## Run locally

Pocket requires Node.js 24.12 or newer.

```sh
npm install
npm run dev
```

To create a production web build or run the checks:

```sh
npm run build
npm test
npm run lint
```

## Set up Firebase Sync

Firebase Sync is optional. Pocket uses your Firebase project to sync your items across devices; it does not provide accounts or bundle project credentials.

1. In the [Firebase Console](https://console.firebase.google.com/), create a project and add a **Web app**.
2. In **Authentication > Sign-in method**, enable **Email/Password**.
3. Create a **Cloud Firestore** database.
4. In **Firestore > Rules**, publish rules that restrict each account to its own data:

   ```javascript
   rules_version = '2';
   service cloud.firestore {
     match /databases/{database}/documents {
       match /users/{userId}/{document=**} {
         allow read, write: if request.auth != null && request.auth.uid == userId;
       }
     }
   }
   ```

5. In **Authentication > Users**, add the email/password user you want to use. Pocket signs in to an existing account; it does not create one.
6. In Pocket, open **Settings > Firebase Sync**. Paste the web app config from **Project settings > Your apps**, enter that account’s email and password, and select **Save & sign in**.
7. Repeat on each device using the same Firebase project config and account.

You can paste either the config JSON or the `const firebaseConfig = { ... }` snippet. The Firebase web app config is stored on the device and is not a service-account credential. Never paste a service-account key into Pocket.

## Android

Install Android Studio with an Android SDK, then build and run the app:

```sh
npm install
npm run build
npm run android:run
```

To build a debug APK:

```sh
npm run android:apk
```

The APK is written to `android/app/build/outputs/apk/debug/app-debug.apk`. Open the native project in Android Studio with `npm run android:open`.

## Linux desktop

The Linux desktop app uses Tauri. Install the [Tauri prerequisites for Linux](https://v2.tauri.app/start/prerequisites/#linux), then run:

```sh
npm install
npm run tauri:dev
```

Build an AppImage and Debian package with:

```sh
npm run tauri:build
```

## Releases

Pushes to `main` build and publish an Android APK, Linux AppImage, and Debian package as a GitHub release. The first release requires these repository Actions secrets for Android signing: `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, and `ANDROID_KEY_PASSWORD`. The signing keystore must be kept secure and reused for future updates.
