export function isOperator(identity:string) {
  return !!identity && (process.env.CREATIVEFIELD_OPERATOR_IDS??"").split(",").some(value=>value.trim()===identity);
}
