// Older invitations combined the bilingual instructions, URL and PIN in one block.
// Keep pasted invitations out of new profiles and hide them on existing room records.
export function isRepresentative(value: string) {
  return (
    /\p{L}/u.test(value) &&
    !/[\p{Cc}\p{Cf}]/u.test(value) &&
    !/https?:|www\.|\/guest\/deal|\bPIN\b|一次性链接|洽谈室|deal\s*room|link một lần/iu.test(value)
  );
}

export function roomDisplayName(user: {
  profile: { displayName: string } | null;
  guestRoomIdentity: { supplierDisplayName: string } | null;
}) {
  const name = user.profile?.displayName;
  const company = user.guestRoomIdentity?.supplierDisplayName;
  if (!company) return name ?? null;
  return name && isRepresentative(name) ? company + ' · ' + name : company;
}
