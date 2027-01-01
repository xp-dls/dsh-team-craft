import type { LibraryMcpAsset, LibraryMcpSecretSlot, MemberLibraryBindings } from '@magic-agents/dsh-team-craft/shared'

export function accountsFor(asset?: LibraryMcpAsset) {
  // Existing assets may require several fields at once. Treat those as one legacy account.
  const groups = new Map<string, LibraryMcpSecretSlot[]>()
  for (const slot of asset?.secretSlots ?? []) {
    const id = slot.accountId ?? 'default'
    if (!groups.has(id)) groups.set(id, [])
    groups.get(id)!.push(slot)
  }
  return Array.from(groups, ([id, slots]) => ({
    id,
    name: slots[0]!.accountName ?? asset!.name,
    login: slots[0]!.accountLogin ?? '',
    slots,
  }))
}

export function boundAccountId(bindings: MemberLibraryBindings | undefined, assetId: string) {
  return bindings?.mcpAssetIds.includes(assetId) ? bindings.mcpAccountIds?.[assetId] ?? 'default' : undefined
}

export function accountFor(asset: LibraryMcpAsset, bindings?: MemberLibraryBindings) {
  return accountsFor(asset).find(a => a.id === boundAccountId(bindings, asset.id))
}
