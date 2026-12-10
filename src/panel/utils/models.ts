export function parseGatewayPrefix(modelId: string): string {
  const index = modelId.indexOf('/')

  return index <= 0 ? '' : modelId.slice(0, index)
}
