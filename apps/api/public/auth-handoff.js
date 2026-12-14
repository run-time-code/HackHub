/* global document, window */

"use strict";

(() => {
    const flow = document.body.dataset.authFlow;
    const status = document.getElementById("auth-status");
    const form = document.getElementById("reset-password-form");
    const url = new URL(window.location.href);
    const handoff = new URLSearchParams(url.hash.slice(1)).get("handoff") ||
        url.searchParams.get("handoff");

    window.history.replaceState(null, "", url.pathname);

    if (!handoff) {
        status.textContent = "This link is invalid or has expired. Request a new link from HackHub.";
        return;
    }

    async function submit(path, body) {
        const csrfResponse = await fetch("/api/auth/csrf-token", {
            credentials: "same-origin",
        });
        if (!csrfResponse.ok) throw new Error("Unable to start a secure request.");
        const { csrfToken } = await csrfResponse.json();

        return fetch(`/api/auth/${path}`, {
            method: "POST",
            credentials: "same-origin",
            headers: {
                "Content-Type": "application/json",
                "X-CSRF-Token": csrfToken,
            },
            body: JSON.stringify({ ...body, handoff }),
        });
    }

    if (flow === "verify") {
        submit("verify-email", {})
            .then((response) => {
                if (!response.ok) throw new Error("This link may have expired. Request a new one from HackHub.");
                status.textContent = "Your email is verified. You can now log in.";
            })
            .catch((error) => {
                status.textContent = error.message;
            });
        return;
    }

    form.addEventListener("submit", async (event) => {
        event.preventDefault();
        const password = form.elements.password.value;
        const confirmPassword = form.elements.confirmPassword.value;
        if (password !== confirmPassword) {
            status.textContent = "The passwords do not match.";
            return;
        }

        const button = form.querySelector("button");
        button.disabled = true;
        try {
            const response = await submit("reset-password", { password });
            if (!response.ok) throw new Error("This link may have expired or the password is invalid.");
            status.textContent = "Your password has been updated.";
            form.hidden = true;
        } catch (error) {
            status.textContent = error.message;
            button.disabled = false;
        }
    });
})();
