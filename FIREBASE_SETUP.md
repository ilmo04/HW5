# Firebase setup (replaces MongoDB)

## 1. Enable Email/Password sign-in

1. Open [Firebase Console](https://console.firebase.google.com) → your project **mgt575-91f54**.
2. Go to **Authentication** → **Sign-in method**.
3. Enable **Email/Password** (first option). Save.

## 2. Firestore indexes (optional)

When you first run the app, Firestore may show an error with a **link to create an index**. Click it to create the index in the console.

Or deploy indexes with Firebase CLI:

```bash
firebase deploy --only firestore:indexes
```

(Requires `firebase init` and `firestore.indexes.json` in the project; the file is already there.)

## 3. Firestore security rules (recommended)

In Firebase Console → **Firestore** → **Rules**, use rules that allow read/write only for authenticated users (or restrict by `request.auth.uid` / document fields as needed). Example for development:

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /{document=**} {
      allow read, write: if request.auth != null;
    }
  }
}
```

For production, tighten rules per collection (e.g. users can only read/write their own docs).

## 4. Run the app

- Backend: `npm run server` (no MongoDB needed).
- Frontend: `npm run client`.
- Log in / create account via the app; data is stored in Firebase (Auth + Firestore).
