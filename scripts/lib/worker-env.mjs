// Offline compilers/hashers do not need the node's operator capability.
// Windows environment variable names are case-insensitive.
export function withoutMiningToken(env = process.env) {
  return Object.fromEntries(Object.entries(env)
    .filter(([key]) => key.toUpperCase() !== 'RUBIK_MINING_CONTROL_TOKEN'));
}
