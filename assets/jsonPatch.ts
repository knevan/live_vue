/*!
 * Simplified JSON Patch functionality extracted from https://github.com/Starcounter-Jack/JSON-Patch/blob/master/src/core.ts
 * (c) 2013-2021 Joachim Wester
 * MIT license
 */

import { toRaw } from "vue"

// Type definitions
export type Operation =
  | AddOperation
  | RemoveOperation
  | ReplaceOperation
  | MoveOperation
  | CopyOperation
  | TestOperation
  | UpsertOperation
  | LimitOperation

export interface BaseOperation {
  path: string
}

export interface AddOperation extends BaseOperation {
  op: "add"
  value: any
}

export interface RemoveOperation extends BaseOperation {
  op: "remove"
}

export interface ReplaceOperation extends BaseOperation {
  op: "replace"
  value: any
}

export interface MoveOperation extends BaseOperation {
  op: "move"
  from: string
}

export interface CopyOperation extends BaseOperation {
  op: "copy"
  from: string
}

export interface TestOperation extends BaseOperation {
  op: "test"
  value: any
}

export interface UpsertOperation extends BaseOperation {
  op: "upsert"
  value: any
}

export interface LimitOperation extends BaseOperation {
  op: "limit"
  value: number
}

// Helper functions
function deepClone<T>(obj: T): T {
  if (obj === null || typeof obj !== "object") return obj
  if (obj instanceof Date) return new Date(obj.getTime()) as any
  if (Array.isArray(obj)) return obj.map(item => deepClone(item)) as any

  const cloned = {} as T
  for (const key in obj) {
    if (obj.hasOwnProperty(key)) {
      cloned[key] = deepClone(obj[key])
    }
  }
  return cloned
}

function unescapePathComponent(path: string): string {
  return path.replace(/~1/g, "/").replace(/~0/g, "~")
}

interface DomIdArrayIndex {
  // Exact __dom_id -> index map while no mid-array shift has occurred; null after a shift
  indexMap: Map<string, number> | null
  // Exact set of present __dom_id keys (valid only when hasDuplicates is false)
  idSet: Set<string>
  hasDuplicates: boolean
}

type BatchIndexCache = Map<any[], DomIdArrayIndex>

function getDomId(item: any): string | null {
  if (item && typeof item === "object" && "__dom_id" in item && item.__dom_id != null) {
    return String(item.__dom_id)
  }
  return null
}

function getOrBuildIndex(rawArray: any[], cache: BatchIndexCache): DomIdArrayIndex {
  let entry = cache.get(rawArray)
  if (entry) return entry

  const indexMap = new Map<string, number>()
  const idSet = new Set<string>()
  let hasDuplicates = false

  for (let i = 0; i < rawArray.length; i++) {
    const domId = getDomId(rawArray[i])
    if (domId !== null) {
      if (idSet.has(domId)) {
        hasDuplicates = true
      } else {
        idSet.add(domId)
        indexMap.set(domId, i)
      }
    }
  }

  entry = { indexMap, idSet, hasDuplicates }
  cache.set(rawArray, entry)
  return entry
}

function findDomIdIndex(
  arrayObj: any[],
  targetId: any,
  strict: boolean,
  cache?: BatchIndexCache
): number {
  const raw = toRaw(arrayObj)
  const targetKey = String(targetId)

  if (cache) {
    const entry = getOrBuildIndex(raw, cache)
    if (!entry.hasDuplicates) {
      if (!entry.idSet.has(targetKey)) {
        return -1
      }
      if (entry.indexMap !== null) {
        const idx = entry.indexMap.get(targetKey)
        if (idx !== undefined) {
          const candidate = raw[idx]
          if (candidate && typeof candidate === "object" && (strict ? candidate.__dom_id === targetId : candidate.__dom_id == targetId)) {
            return idx
          }
        }
      }
    }
  }

  for (let i = 0; i < raw.length; i++) {
    const item = raw[i]
    if (item && typeof item === "object" && (strict ? item.__dom_id === targetId : item.__dom_id == targetId)) {
      return i
    }
  }

  return -1
}

function resolveDomIdIndex(component: string, arrayObj: any[], cache?: BatchIndexCache): number | null {
  const targetId = component.substring(2)
  const index = findDomIdIndex(arrayObj, targetId, false, cache)

  if (index === -1) {
    console.warn(`JSON Patch: Item with __dom_id "${targetId}" not found in array, skipping operation`)
    return null
  }

  return index
}

function readPathSegment(path: string, start: number, end: number): string {
  const segment = path.slice(start, end)
  return segment.indexOf("~") === -1 ? segment : unescapePathComponent(segment)
}

function resolveArrayIndex(
  key: string,
  arrayObj: any[],
  allowAppend: boolean,
  cache?: BatchIndexCache
): number | null {
  if (key.startsWith("$$")) {
    return resolveDomIdIndex(key, arrayObj, cache)
  }

  if (key === "-") return allowAppend ? arrayObj.length : arrayObj.length - 1
  return parseInt(key, 10)
}

/**
 * Retrieves a value from a JSON document by a JSON pointer.
 */
export function getValueByPointer(document: any, pointer: string): any {
  if (pointer === "") return document

  let obj = document
  let segmentStart = 1

  while (segmentStart <= pointer.length) {
    const segmentEnd = pointer.indexOf("/", segmentStart)
    const end = segmentEnd === -1 ? pointer.length : segmentEnd
    const resolvedKey = readPathSegment(pointer, segmentStart, end)

    if (Array.isArray(obj)) {
      const idx = resolveArrayIndex(resolvedKey, obj, false)
      if (idx === null) return undefined
      obj = obj[idx]
    } else {
      obj = obj[resolvedKey]
    }

    if (segmentEnd === -1) break
    segmentStart = segmentEnd + 1
  }

  return obj
}

/**
 * Apply a single JSON Patch Operation on a JSON document in-place.
 * Modifies the original document to maintain Vue reactivity.
 */
export function applyOperation<T>(document: T, operation: Operation): T {
  return applyPatchOperation(
    document,
    operation.op,
    operation.path,
    "value" in operation ? operation.value : undefined,
    "from" in operation ? operation.from : undefined
  )
}

export function applyPatchOperation<T>(
  document: T,
  op: Operation["op"],
  path: string,
  value?: AddOperation["value"],
  from?: string,
  indexCache?: BatchIndexCache
): T {
  if (path === "") {
    switch (op) {
      case "add":
      case "replace":
        return value
      case "move":
      case "copy":
        return getValueByPointer(document, from || "")
      case "test":
        return document
      case "remove":
        return null as any
    }
  }

  let obj = document as any
  let segmentStart = 1

  while (true) {
    const segmentEnd = path.indexOf("/", segmentStart)
    if (segmentEnd === -1) break

    const key = readPathSegment(path, segmentStart, segmentEnd)

    if (Array.isArray(obj)) {
      const index = resolveArrayIndex(key, obj, false, indexCache)
      if (index === null) return document
      obj = obj[index]
    } else {
      obj = obj[key]
    }

    segmentStart = segmentEnd + 1
  }

  const unescapedKey = readPathSegment(path, segmentStart, path.length)

  if (Array.isArray(obj)) {
    const resolvedIndex = resolveArrayIndex(unescapedKey, obj, true, indexCache)
    if (resolvedIndex === null) return document
    const index = resolvedIndex
    const rawArr = indexCache ? toRaw(obj) : null
    const cached = rawArr && indexCache ? indexCache.get(rawArr) : undefined

    switch (op) {
      case "add":
        if (index === obj.length) {
          obj.push(value)
          if (cached) {
            const domId = getDomId(value)
            if (domId !== null) {
              if (cached.idSet.has(domId)) {
                cached.hasDuplicates = true
              } else {
                cached.idSet.add(domId)
                cached.indexMap?.set(domId, index)
              }
            }
          }
        } else {
          obj.splice(index, 0, value)
          if (cached) {
            const domId = getDomId(value)
            if (domId !== null) {
              if (cached.idSet.has(domId)) cached.hasDuplicates = true
              else cached.idSet.add(domId)
            }
            cached.indexMap = null
          }
        }
        break
      case "remove": {
        const removedDomId = cached && rawArr ? getDomId(rawArr[index]) : null
        const isLast = index === obj.length - 1
        if (isLast) {
          obj.pop()
        } else {
          obj.splice(index, 1)
        }
        if (cached) {
          if (removedDomId !== null && !cached.hasDuplicates) {
            cached.idSet.delete(removedDomId)
            cached.indexMap?.delete(removedDomId)
          }
          if (!isLast) cached.indexMap = null
        }
        break
      }
      case "replace": {
        const oldDomId = cached && rawArr ? getDomId(rawArr[index]) : null
        obj[index] = value
        if (cached && !cached.hasDuplicates) {
          const newDomId = getDomId(value)
          if (oldDomId !== newDomId) {
            if (oldDomId !== null) {
              cached.idSet.delete(oldDomId)
              cached.indexMap?.delete(oldDomId)
            }
            if (newDomId !== null) {
              if (cached.idSet.has(newDomId)) {
                cached.hasDuplicates = true
              } else {
                cached.idSet.add(newDomId)
                cached.indexMap?.set(newDomId, index)
              }
            }
          }
        }
        break
      }
      case "upsert":
        if (value && typeof value === "object" && "__dom_id" in value) {
          const existingIndex = findDomIdIndex(obj, value.__dom_id, true, indexCache)

          if (existingIndex !== -1) {
            obj[existingIndex] = value
          } else {
            const insertAtEnd = index === obj.length
            if (insertAtEnd) {
              obj.push(value)
            } else {
              obj.splice(index, 0, value)
            }
            const entry = rawArr && indexCache ? indexCache.get(rawArr) : undefined
            if (entry) {
              const domId = getDomId(value)
              if (domId !== null) {
                if (entry.idSet.has(domId)) {
                  entry.hasDuplicates = true
                } else {
                  entry.idSet.add(domId)
                  if (insertAtEnd) entry.indexMap?.set(domId, index)
                }
              }
              if (!insertAtEnd) entry.indexMap = null
            }
          }
        } else if (index === obj.length) {
          obj.push(value)
        } else {
          obj.splice(index, 0, value)
          if (cached) cached.indexMap = null
        }
        break
      case "move": {
        const moveValue = getValueByPointer(document, from || "")
        if (moveValue === undefined) return document
        applyPatchOperation(document, "remove", from || "", undefined, undefined, indexCache)
        obj.splice(index, 0, moveValue)
        if (rawArr && indexCache) indexCache.delete(rawArr)
        break
      }
      case "copy":
        obj.splice(index, 0, deepClone(getValueByPointer(document, from || "")))
        if (rawArr && indexCache) indexCache.delete(rawArr)
        break
      case "test":
        break
      case "limit":
        if (value >= 0) {
          if (value < obj.length) {
            obj.splice(value)
            if (rawArr && indexCache) indexCache.delete(rawArr)
          }
        } else {
          const keepCount = Math.abs(value)
          if (keepCount < obj.length) {
            obj.splice(0, obj.length - keepCount)
            if (rawArr && indexCache) indexCache.delete(rawArr)
          }
        }
        break
    }
  } else {
    switch (op) {
      case "add":
      case "replace":
        if (indexCache && Array.isArray(obj[unescapedKey])) {
          indexCache.delete(toRaw(obj[unescapedKey]))
        }
        obj[unescapedKey] = value
        break
      case "remove":
        if (indexCache && Array.isArray(obj[unescapedKey])) {
          indexCache.delete(toRaw(obj[unescapedKey]))
        }
        delete obj[unescapedKey]
        break
      case "move": {
        const moveValue = getValueByPointer(document, from || "")
        applyPatchOperation(document, "remove", from || "", undefined, undefined, indexCache)
        obj[unescapedKey] = moveValue
        break
      }
      case "copy":
        obj[unescapedKey] = deepClone(getValueByPointer(document, from || ""))
        break
      case "test":
        break
      case "limit": {
        const targetArray = obj[unescapedKey]
        if (Array.isArray(targetArray)) {
          if (value >= 0) {
            if (value < targetArray.length) {
              targetArray.splice(value)
              if (indexCache) indexCache.delete(toRaw(targetArray))
            }
          } else {
            const keepCount = Math.abs(value)
            if (keepCount < targetArray.length) {
              targetArray.splice(0, targetArray.length - keepCount)
              if (indexCache) indexCache.delete(toRaw(targetArray))
            }
          }
        }
        break
      }
    }
  }

  return document
}

function resolveArrayAtPath(
  document: any,
  arrayPath: string,
  indexCache?: BatchIndexCache
): any[] | null {
  let obj = document
  if (arrayPath === "") return Array.isArray(obj) ? obj : null

  let segmentStart = 1
  while (segmentStart <= arrayPath.length) {
    const segmentEnd = arrayPath.indexOf("/", segmentStart)
    const end = segmentEnd === -1 ? arrayPath.length : segmentEnd
    const key = readPathSegment(arrayPath, segmentStart, end)

    if (Array.isArray(obj)) {
      const index = resolveArrayIndex(key, obj, false, indexCache)
      if (index === null) return null
      obj = obj[index]
    } else if (obj != null) {
      obj = obj[key]
    } else {
      return null
    }

    if (segmentEnd === -1) break
    segmentStart = segmentEnd + 1
  }

  return Array.isArray(obj) ? obj : null
}

function splitDomIdRemovePath(path: string): { arrayPath: string; targetId: string } | null {
  const lastSlash = path.lastIndexOf("/")
  if (lastSlash === -1) return null
  if (path.charCodeAt(lastSlash + 1) !== 36 || path.charCodeAt(lastSlash + 2) !== 36) return null
  const segment = readPathSegment(path, lastSlash + 1, path.length)
  if (!segment.startsWith("$$")) return null
  return { arrayPath: path.slice(0, lastSlash), targetId: segment.substring(2) }
}

function splitCoalescableUpsertPath(path: string): { arrayPath: string; segment: "-" | "0" } | null {
  const lastSlash = path.lastIndexOf("/")
  if (lastSlash === -1 || lastSlash + 2 !== path.length) return null
  const ch = path.charCodeAt(lastSlash + 1)
  if (ch === 45) return { arrayPath: path.slice(0, lastSlash), segment: "-" }
  if (ch === 48) return { arrayPath: path.slice(0, lastSlash), segment: "0" }
  return null
}

function applyLimitToArray(arr: any[], value: number, indexCache?: BatchIndexCache): void {
  if (value >= 0) {
    if (value < arr.length) {
      arr.splice(value)
      if (indexCache) indexCache.delete(toRaw(arr))
    }
  } else {
    const keepCount = Math.abs(value)
    if (keepCount < arr.length) {
      arr.splice(0, arr.length - keepCount)
      if (indexCache) indexCache.delete(toRaw(arr))
    }
  }
}

function applyBatchDomIdRemoves(
  arr: any[],
  targetIds: string[],
  indexCache?: BatchIndexCache
): void {
  const raw = toRaw(arr)
  const entry = indexCache ? getOrBuildIndex(raw, indexCache) : undefined
  const indicesToRemove = new Set<number>()

  for (const targetId of targetIds) {
    let idx = -1
    if (entry && !entry.hasDuplicates && entry.indexMap !== null) {
      const cachedIdx = entry.indexMap.get(targetId)
      if (cachedIdx !== undefined && !indicesToRemove.has(cachedIdx)) {
        const candidate = raw[cachedIdx]
        if (candidate && typeof candidate === "object" && candidate.__dom_id == targetId) {
          idx = cachedIdx
        }
      }
    }
    if (idx === -1) {
      for (let i = 0; i < raw.length; i++) {
        if (indicesToRemove.has(i)) continue
        const item = raw[i]
        if (item && typeof item === "object" && item.__dom_id == targetId) {
          idx = i
          break
        }
      }
    }
    if (idx === -1) {
      console.warn(`JSON Patch: Item with __dom_id "${targetId}" not found in array, skipping operation`)
    } else {
      indicesToRemove.add(idx)
    }
  }

  if (indicesToRemove.size === 0) return

  // Compact in a single pass through the reactive Proxy so each surviving element shifts at most once
  let write = 0
  let started = false
  for (let read = 0; read < raw.length; read++) {
    if (indicesToRemove.has(read)) {
      started = true
      continue
    }
    if (started) {
      arr[write] = raw[read]
    }
    write++
  }
  arr.length = write
  if (indexCache) indexCache.delete(raw)
}

/**
 * Apply a JSON-Patch sequence to a JSON document in-place.
 * Modifies the original document to maintain Vue reactivity.
 */
export function applyPatch<T>(document: T, patch: ReadonlyArray<Operation>): T {
  let result = document
  const indexCache: BatchIndexCache | undefined = patch.length > 1 ? new Map() : undefined

  for (let i = 0; i < patch.length; i++) {
    const operation = patch[i]

    // Coalesce consecutive $$dom_id remove ops targeting the same array to avoid O(K*N) reactive splices
    if (operation.op === "remove" && i + 1 < patch.length && patch[i + 1].op === "remove") {
      const first = splitDomIdRemovePath(operation.path)
      if (first) {
        const next = splitDomIdRemovePath(patch[i + 1].path)
        if (next && next.arrayPath === first.arrayPath) {
          const targetIds = [first.targetId, next.targetId]
          let j = i + 2
          while (j < patch.length && patch[j].op === "remove") {
            const parsed = splitDomIdRemovePath(patch[j].path)
            if (!parsed || parsed.arrayPath !== first.arrayPath) break
            targetIds.push(parsed.targetId)
            j++
          }
          const arr = resolveArrayAtPath(result, first.arrayPath, indexCache)
          if (arr) {
            applyBatchDomIdRemoves(arr, targetIds, indexCache)
            i = j - 1
            continue
          }
        }
      }
    }

    // Coalesce repeated [upsert /arr/(-|0), limit /arr N] pairs into a single final limit
    // when upserted __dom_id values are new and unique (flushing limit before any colliding __dom_id).
    if (
      indexCache &&
      operation.op === "upsert" &&
      i + 3 < patch.length &&
      patch[i + 1].op === "limit" &&
      patch[i + 2].op === "upsert" &&
      patch[i + 3].op === "limit"
    ) {
      const firstUpsert = splitCoalescableUpsertPath(operation.path)
      const firstLimit = patch[i + 1] as LimitOperation
      const secondUpsert = splitCoalescableUpsertPath(patch[i + 2].path)
      const secondLimit = patch[i + 3] as LimitOperation

      if (
        firstUpsert &&
        secondUpsert &&
        firstLimit.path === firstUpsert.arrayPath &&
        secondUpsert.arrayPath === firstUpsert.arrayPath &&
        secondLimit.path === firstUpsert.arrayPath &&
        secondLimit.value === firstLimit.value
      ) {
        const arr = resolveArrayAtPath(result, firstUpsert.arrayPath, indexCache)
        if (arr) {
          const raw = toRaw(arr)
          const limitValue = firstLimit.value
          let entry = getOrBuildIndex(raw, indexCache)
          let hasPendingLimit = false
          let k = i

          while (k + 1 < patch.length && patch[k].op === "upsert" && patch[k + 1].op === "limit") {
            const curUpsert = patch[k] as UpsertOperation
            const curLimit = patch[k + 1] as LimitOperation
            const parsed = splitCoalescableUpsertPath(curUpsert.path)
            if (!parsed || parsed.arrayPath !== firstUpsert.arrayPath || curLimit.path !== firstUpsert.arrayPath || curLimit.value !== limitValue) {
              break
            }

            const domId = getDomId(curUpsert.value)
            const isSafeToDefer = domId !== null && !entry.hasDuplicates && !entry.idSet.has(domId)

            if (!isSafeToDefer && hasPendingLimit) {
              applyLimitToArray(arr, limitValue, indexCache)
              entry = getOrBuildIndex(raw, indexCache)
              hasPendingLimit = false
            }

            result = applyPatchOperation(result, "upsert", curUpsert.path, curUpsert.value, undefined, indexCache)
            entry = getOrBuildIndex(raw, indexCache)
            hasPendingLimit = true
            k += 2
          }

          if (hasPendingLimit) {
            applyLimitToArray(arr, limitValue, indexCache)
          }

          i = k - 1
          continue
        }
      }
    }

    result = applyPatchOperation(
      result,
      operation.op,
      operation.path,
      "value" in operation ? operation.value : undefined,
      "from" in operation ? operation.from : undefined,
      indexCache
    )
  }

  return result
}
