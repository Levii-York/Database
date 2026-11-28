const form = document.querySelector("#login-form");
const errorBox = document.querySelector("#form-error");
const submitButton = document.querySelector("#submit-button");
const passwordInput = document.querySelector("#password");
const togglePassword = document.querySelector("#toggle-password");

togglePassword.addEventListener("click", () => {
  const showing = passwordInput.type === "text";
  passwordInput.type = showing ? "password" : "text";
  togglePassword.textContent = showing ? "Show" : "Hide";
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  errorBox.hidden = true;
  submitButton.disabled = true;
  submitButton.textContent = "Checking records…";

  try {
    const response = await fetch("/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: form.email.value,
        password: form.password.value
      })
    });
    const data = await response.json();
    if (!response.ok) {
      errorBox.textContent = data.error || "Sign-in failed.";
      errorBox.hidden = false;
      return;
    }
    window.location.href = "/dashboard";
  } catch {
    errorBox.textContent = "The registrar service is not reachable.";
    errorBox.hidden = false;
  } finally {
    submitButton.disabled = false;
    submitButton.textContent = "Enter the console";
  }
});

fetch("/api/session").then((response) => {
  if (response.ok) window.location.href = "/dashboard";
});
