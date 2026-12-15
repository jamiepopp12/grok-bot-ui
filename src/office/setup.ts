export const GOOGLE_SETUP = [
  "In Google Cloud Console, create an OAuth client ID of type Desktop app.",
  "Enable the Google Calendar API and the Gmail API.",
  "On the consent screen, add yourself as a test user if the app is in testing.",
  "Scopes are calendar.readonly and gmail.readonly. Do not add a send or modify scope.",
  "If Google asks for a redirect URI, add http://127.0.0.1:47332/oauth/callback.",
  "Paste the client ID here. It ends in .apps.googleusercontent.com. Leave the client secret out. Popp Bot uses PKCE and stores the token with Electron safeStorage.",
].join(" ");

export const MICROSOFT_SETUP = [
  "In Microsoft Entra, register an app named Popp Bot.",
  "Supported accounts: personal Microsoft accounts and work or school accounts, so Outlook and Hotmail both work.",
  "Add a Mobile and desktop redirect URI of exactly http://127.0.0.1:47332/oauth/callback.",
  "Allow public client flows. Do not create a client secret.",
  "Delegated permissions: Calendars.Read, Mail.Read, User.Read, and offline_access. Do not add Mail.Send or Mail.ReadWrite.",
  "Paste the Application (client) ID here. Popp Bot stores the token with Electron safeStorage and never sends, replies, deletes, archives, or marks mail read.",
].join(" ");
