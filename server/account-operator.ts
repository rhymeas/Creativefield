/** Who may open the private Overview: the account ids the operator of this server listed in CREATIVEFIELD_OPERATOR_IDS (the
 *  id under Your account → Privacy, or a Supabase user id). Never an email: an address here can be unverified. */
export function isOperator(...identities:Array<string|null|undefined>) {
  const allowed=(process.env.CREATIVEFIELD_OPERATOR_IDS??"").split(",").map(value=>value.trim().toLowerCase()).filter(Boolean);
  return identities.some(identity=>!!identity&&allowed.includes(identity.toLowerCase()));
}
