// Sign-in page: match the copy to this studio's owner_signin setting. Without script (or if the status
// call fails) the page keeps its default copy, which covers both Google and password sign-in.
(async () => {
  let status;
  try {
    const res = await fetch('/api/auth/status', { headers: { Accept: 'application/json' } });
    if (!res.ok) return;
    status = await res.json();
  } catch {
    return;
  }
  const how = document.getElementById('loginHow');
  const emailForm = document.getElementById('passwordEmailForm');
  if (status.ownerSignin === 'password' && how) {
    how.textContent = "Sign in with your email and password. Only the studio's owner can get in.";
  } else if (status.ownerSignin === 'google' && how) {
    how.textContent = "Sign in with Google, using the account you use for IBM Cloud. Only the studio's owner can get in.";
  }
  if (!status.passwordEmail && emailForm) emailForm.classList.add('hidden');
})();
