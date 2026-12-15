import { apiRequest } from "./http";

export function changePassword(payload) {
  return apiRequest("/users/me/change-password", { method: "PUT", body: payload });
}

export function deleteAccount() {
  return apiRequest("/users/me", { method: "DELETE" });
}

export function exportAccountData() {
  return apiRequest("/users/me/export");
}

export function getPromotionConsent() {
  return apiRequest("/users/me/promotion-consent");
}

export function updatePromotionConsent(enabled) {
  return apiRequest("/users/me/promotion-consent", {
    method: "PUT",
    body: { enabled },
  });
}
