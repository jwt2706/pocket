# pocket

## Task ordering

Drag the grip beside a task to change its saved order. Use the **Auto order** button to restore due-date and priority ordering across all tasks.

## Android APK

Install Node.js 24.12+ and Android Studio with an Android SDK (API 24 or newer). On the first setup:

```sh
npm install
npm run build
npx cap add android
```

Build a debug APK with:

```sh
npm run android:apk
```

The APK is written to `android/app/build/outputs/apk/debug/app-debug.apk`. Open the native project in Android Studio with `npm run android:open`, or run it on a connected device/emulator with `npm run android:run`.

## Automatic releases

Every push to `main` builds a signed APK and Linux desktop packages, then publishes them together in a GitHub release. Before the first release, configure these repository Actions secrets:

- `ANDROID_KEYSTORE_BASE64`: base64-encoded Java keystore containing the app's long-lived signing key.
- `ANDROID_KEYSTORE_PASSWORD`: keystore password.
- `ANDROID_KEY_ALIAS`: key alias in the keystore.
- `ANDROID_KEY_PASSWORD`: key password.

Create a key with `keytool -genkeypair -v -keystore pocket-release.jks -alias pocket -keyalg RSA -keysize 2048 -validity 10000`. Encode it with `base64 -w 0 pocket-release.jks`, then add the encoded value and passwords as the repository secrets above. Keep the keystore and its passwords backed up securely; never commit them or rotate them, because every update must use the same signing key. The release workflow fails instead of publishing if signing is not configured.

The previously published v0.0.1 and v0.0.2 APKs were signed with different temporary debug keys, so neither can be updated in place with the new release key. To install the first stable-key release, uninstall the old app and install the new APK; uninstalling clears its local data. Afterward, normal in-place updates with the same package ID and signing key retain the app's IndexedDB data. The app does not currently have an in-app data export feature. Local debug APKs use a different key and cannot update an installation from GitHub Releases.

The workflow increments the patch version from the highest `vMAJOR.MINOR.PATCH` tag, and the Android version code increases with each workflow run. A Play Protect or unknown-source warning may still appear because the APK is installed outside an app store; signing provides update identity, not store verification.

## Linux desktop app

The Linux desktop app uses Tauri to package the shared web UI. The Android app remains on Capacitor so its native notifications and speech recognition keep working.

Install the Tauri Linux prerequisites for your distribution, then run:

```sh
npm install
npm run tauri:dev
```

Build an AppImage and Debian package with:

```sh
npm run tauri:build
```

Each GitHub release includes the signed Android APK, Linux AppImage, and Debian package.

## Firebase sync

1. In the [Firebase Console](https://console.firebase.google.com/), create a project, add a web app, and copy its config from **Project settings > Your apps**.
2. Enable **Email/Password** in **Authentication > Sign-in method**, then create a **Cloud Firestore** database.
3. In Firestore **Rules**, publish rules that limit each account to its own data:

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

4. In Firebase **Authentication > Users**, select **Add user** and create the email/password account you will use on your devices. Pocket signs in to existing accounts; it does not create accounts.
5. On each device, open **Settings > Firebase Sync**, paste the config shown under **Your apps** (JSON or the `const firebaseConfig = { ... }` snippet both work), enter the account email and password, and select **Save**.
6. Select **Sync now** to merge changes with Firestore. Pocket keeps a local copy for offline use; sync is manual, and conflicting edits ask which version to keep.

The Firestore rules above prevent other accounts from reading or changing your records. Each signed-in user can access only their own `users/{uid}` data.

The web app config is stored on the device and is not a privileged credential. Never enter a service-account key in Pocket. Pocket does not bundle Firebase project credentials.
