export const ROLE_LABEL: Record<string, string> = { owner: "Owner", admin: "Admin", bookkeeper: "Bookkeeper", viewer: "Viewer" };
export const ROLE_HINT: Record<string, string> = {
  owner: "Everything, including billing and team.",
  admin: "Everything except billing and team. Gets owner notifications.",
  bookkeeper: "Can add and edit records and books. No notifications.",
  viewer: "Read-only.",
};
export const INVITE_ROLES = ["admin", "bookkeeper", "viewer"] as const;
