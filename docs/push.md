# Push notifications

You get a notification when a chat finishes or asks for your answer (an approval in Ask mode, a question from an extension, an MCP server the agent wants). Chats you are looking at do not notify.

| Where | How |
|---|---|
| Android app | Firebase Cloud Messaging. Arrives with the app closed. |
| Windows and Linux apps | System notifications. Closing the window leaves the app in the tray so they keep coming. |
| Browser tab | Web notifications while the tab is open (Settings → Notifications → Allow). |

The desktop apps and the browser need no setup. Android needs a Firebase project, because Android only wakes closed apps through Google's push service. Push is free and the project costs nothing.

## Set up Android push

1. Open [console.firebase.google.com](https://console.firebase.google.com) and create a project. Analytics is not needed.
2. Add an Android app. Use the app id from `desktop/src-tauri/tauri.conf.json` (`identifier`).
3. Download `google-services.json` and put it at `desktop/src-tauri/gen/android/app/src/main/assets/google-services.json`. Build the APK. The app reads this file at start; without it the app works, only without push.
4. In the Firebase console open Project settings → Service accounts → Generate new private key. Save the file on the computer that runs the server as `~/.pi-remote/fcm-service-account.json`, or point `fcmServiceAccount` in `config.json` at it. This key can send push to your app, so keep it private and never commit it.
5. Open the app on the phone once and allow notifications. Settings → Notifications lists the phone; send a test from there.

The server signs in to FCM with the service account key itself (no Google SDK) and sends data-only messages; the app builds the notification and opens the chat when you tap it.

## Notes

- `google-services.json` is not secret in the way the service account key is, but it ties the app to your project, so it is not committed here. Every fork uses its own project.
- Changing the app id (`identifier`) means registering the new id in Firebase too.
- Devices that stop accepting push (uninstalled apps) are removed automatically.
