/** Codes of the two funding methods an investment account gets (T129): "A" and "R" plus a letter of its name, the first free. */
export function proposeFundingCodes(investmentName: string, used: string[]): { aporte: string; resgate: string } {
  const taken = new Set(used.map((c) => c.toUpperCase()));
  const letters = [...new Set([...investmentName.normalize("NFD").replace(/[^A-Za-z]/g, "").toUpperCase(), ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"])];
  const free = (prefix: string, avoid: string) => {
    const l = letters.find((x) => !taken.has(prefix + x) && prefix + x !== avoid);
    return prefix + (l ?? "X"); // ponytail: 26 free letters per prefix; past that the person types another code
  };
  const aporte = free("A", "");
  return { aporte, resgate: free("R", aporte) };
}
