import type { Operation } from "./jsonPatch.js"

export const decodeCompactPatch = (payload: string | null): Operation[] => {
  if (!payload) return []

  const operations: Operation[] = []
  let offset = 0

  while (offset < payload.length) {
    const code = payload[offset++]

    if (code === "n") {
      offset = skipDigits(payload, offset)
      continue
    }

    const op = opFromCode(code)
    const pathLength = readLength(payload, offset)
    offset = nextOffset

    const path = payload.slice(offset, offset + pathLength)
    offset += pathLength

    if (op === "remove") {
      operations.push({ op, path })
      continue
    }

    const tag = payload[offset++]

    if (tag === "z") {
      operations.push({ op, path, value: null } as Operation)
      continue
    }

    if (tag === "b") {
      operations.push({ op, path, value: payload[offset++] === "1" } as Operation)
      continue
    }

    const valueLength = readLength(payload, offset)
    offset = nextOffset

    const rawValue = payload.slice(offset, offset + valueLength)
    offset += valueLength

    if (tag === "n") {
      operations.push({ op, path, value: Number(rawValue) } as Operation)
    } else if (tag === "s") {
      operations.push({ op, path, value: rawValue } as Operation)
    } else if (tag === "J") {
      operations.push({ op, path, value: decodeCompactJson(rawValue) } as Operation)
    } else {
      throw new Error(`Unknown LiveVue patch value tag: ${tag}`)
    }
  }

  return operations
}

const opFromCode = (code: string): Operation["op"] => {
  switch (code) {
    case "a":
      return "add"
    case "d":
      return "remove"
    case "r":
      return "replace"
    case "u":
      return "upsert"
    case "l":
      return "limit"
    default:
      throw new Error(`Unknown LiveVue patch operation code: ${code}`)
  }
}

// Updated synchronously by readLength to avoid allocating { value, offset } per field
let nextOffset = 0

const readLength = (payload: string, offset: number): number => {
  let value = 0
  let hasDigits = false

  while (offset < payload.length) {
    const code = payload.charCodeAt(offset)
    if (code < 48 || code > 57) break
    value = value * 10 + code - 48
    offset++
    hasDigits = true
  }

  if (!hasDigits || payload.charCodeAt(offset) !== 58) throw new Error("Invalid LiveVue patch length prefix")
  nextOffset = offset + 1
  return value
}

const skipDigits = (payload: string, offset: number): number => {
  while (offset < payload.length) {
    const code = payload.charCodeAt(offset)
    if (code < 48 || code > 57) break
    offset++
  }

  return offset
}

export const decodeCompactJson = (value: string): any => {
  if (value.indexOf("~") === -1) {
    return JSON.parse(value.replace(/\^/g, '"'))
  }

  return JSON.parse(
    value.replace(/~~|~\^|\^/g, match => {
      if (match === "~~") return "~"
      if (match === "~^") return "^"
      return '"'
    })
  )
}
