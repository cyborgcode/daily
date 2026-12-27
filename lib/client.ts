// The cookie of the session is out of reach here, so a mark in this browser's storage tells the page,
// also without the network, whether someone is signed in.
const SESSION = 'session';
export const signedIn = () => localStorage.getItem(SESSION) !== null;
export const begin = () => localStorage.setItem(SESSION, '1');

// Also when the server says that the session is over. What isn't sent yet stays for the next sign-in.
export function end() {
  localStorage.removeItem(SESSION);
  location.replace('/signin');
}

// Without the network the cookie stays behind, and the sign-in page clears it.
export const forget = () => fetch('/api/session', { method: 'DELETE' }).then(() => {}, () => {});
export async function signOut() {
  await forget();
  end();
}
