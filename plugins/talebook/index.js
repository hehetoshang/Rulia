'use strict'

const TALEBOOK_ARCHIVE_FORMATS = ['CBZ', 'CBR', 'ZIP', 'RAR', '7Z', 'TAR']
const TALEBOOK_SCAN_BATCH_SIZE = 60
const TALEBOOK_CACHE_TTL_MS = 5 * 60 * 1000

function getBaseUrl () {
  const config = window.Rulia.getUserConfig() || {}
  const baseUrl = String(config.baseUrl || '').trim().replace(/\/+$/, '')
  if (!baseUrl) {
    throw new Error('Please provide the Talebook Base URL in plugin config')
  }
  if (!/^https?:\/\//i.test(baseUrl)) {
    throw new Error('Talebook Base URL must start with http:// or https://')
  }
  return baseUrl
}

function absoluteUrl (value) {
  if (!value) return ''
  return new URL(value, getBaseUrl() + '/').toString()
}

function parseApiResponse (rawResponse) {
  let response
  try {
    response = JSON.parse(rawResponse)
  } catch (error) {
    throw new Error('Talebook returned an invalid response. Check the Base URL and Authorization header')
  }

  if (!response || response.err !== 'ok') {
    throw new Error((response && response.msg) || (response && response.err) || 'Talebook request failed')
  }
  return response
}

async function requestApi (path, query) {
  const payload = new URLSearchParams()
  Object.keys(query || {}).forEach(key => {
    if (query[key] !== undefined && query[key] !== null && query[key] !== '') {
      payload.append(key, String(query[key]))
    }
  })

  const rawResponse = await window.Rulia.httpRequest({
    url: getBaseUrl() + path,
    method: 'GET',
    payload: payload.toString(),
    timeout: 30000
  })
  return parseApiResponse(rawResponse)
}

function cacheKey (keyword) {
  return 'talebook:comic-list:' + getBaseUrl() + ':' + String(keyword || '')
}

function emptyCache () {
  return {
    comics: [],
    scanned: 0,
    sourceTotal: null,
    completed: false,
    updatedAt: Date.now()
  }
}

function loadCache (keyword) {
  try {
    const raw = window.Rulia.sessionStorage.getItem(cacheKey(keyword))
    if (!raw) return emptyCache()

    const value = JSON.parse(raw)
    if (!value || !Array.isArray(value.comics) || Date.now() - value.updatedAt > TALEBOOK_CACHE_TTL_MS) {
      return emptyCache()
    }
    return value
  } catch (error) {
    return emptyCache()
  }
}

function saveCache (keyword, value) {
  value.updatedAt = Date.now()
  try {
    window.Rulia.sessionStorage.setItem(cacheKey(keyword), JSON.stringify(value))
  } catch (error) {
    // A cache failure must not prevent the library from loading.
  }
}

function isComic (book) {
  return String(book && book.media_type || '').toLowerCase() === 'comic'
}

async function loadComicsThrough (keyword, requiredCount) {
  const state = loadCache(keyword)
  const path = keyword ? '/api/search' : '/api/library'

  while (!state.completed && state.comics.length < requiredCount) {
    const query = {
      start: state.scanned,
      size: TALEBOOK_SCAN_BATCH_SIZE
    }
    if (keyword) query.name = keyword

    const response = await requestApi(path, query)
    const books = Array.isArray(response.books) ? response.books : []
    const total = Number(response.total)
    if (Number.isFinite(total) && total >= 0) state.sourceTotal = total

    state.comics.push(...books.filter(isComic))
    state.scanned += books.length
    state.completed = books.length === 0 || (state.sourceTotal !== null && state.scanned >= state.sourceTotal)

    // Avoid requesting the same offset forever if a malformed server response
    // reports more results but returns an empty page.
    if (books.length === 0) state.completed = true
    saveCache(keyword, state)
  }

  return state.comics
}

function mangaReference (bookId) {
  return JSON.stringify({ bookId: Number(bookId) })
}

function chapterReference (file) {
  return JSON.stringify({
    archiveUrl: absoluteUrl(file.href),
    format: String(file.format || '').toUpperCase()
  })
}

function decodeText (value) {
  return String(value || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p\s*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function bookDescription (book) {
  const metadata = []
  if (book.author) metadata.push('Author: ' + book.author)
  if (book.series) metadata.push('Series: ' + book.series)
  if (book.tag) metadata.push('Tags: ' + book.tag)

  const comments = decodeText(book.comments)
  if (comments) metadata.push(comments)
  return metadata.join('\n\n')
}

async function getMangaList (page = 1, pageSize = 10, keyword = '') {
  try {
    const safePage = Math.max(1, parseInt(page, 10) || 1)
    const safePageSize = Math.max(1, parseInt(pageSize, 10) || 10)
    const normalizedKeyword = String(keyword || '').trim()
    const start = (safePage - 1) * safePageSize
    const comics = await loadComicsThrough(normalizedKeyword, start + safePageSize)

    const result = {
      list: comics.slice(start, start + safePageSize).map(book => ({
        title: book.title,
        url: mangaReference(book.id),
        coverUrl: absoluteUrl(book.img || ('/get/cover/' + book.id + '.jpg'))
      }))
    }
    window.Rulia.endWithResult(result)
  } catch (error) {
    window.Rulia.endWithException(error.message || String(error))
  }
}

async function getMangaData (reference = '') {
  try {
    const metadata = JSON.parse(reference)
    if (!metadata || !Number.isFinite(Number(metadata.bookId))) {
      throw new Error('Invalid Talebook manga reference')
    }

    const response = await requestApi('/api/book/' + Number(metadata.bookId), {})
    const book = response.book || {}
    const files = (Array.isArray(book.files) ? book.files : [])
      .filter(file => TALEBOOK_ARCHIVE_FORMATS.includes(String(file.format || '').toUpperCase()) && file.href)
      .sort((left, right) => {
        return TALEBOOK_ARCHIVE_FORMATS.indexOf(String(left.format).toUpperCase()) -
          TALEBOOK_ARCHIVE_FORMATS.indexOf(String(right.format).toUpperCase())
      })

    if (files.length === 0) {
      throw new Error('This comic has no supported CBZ, CBR, ZIP or RAR archive')
    }

    const result = {
      title: book.title || 'Untitled',
      description: bookDescription(book),
      coverUrl: absoluteUrl(book.img || ('/get/cover/' + metadata.bookId + '.jpg')),
      chapterList: files.map(file => ({
        title: files.length === 1
          ? (book.title || String(file.format))
          : (book.title || 'Archive') + ' (' + String(file.format).toUpperCase() + ')',
        url: chapterReference(file)
      }))
    }
    window.Rulia.endWithResult(result)
  } catch (error) {
    window.Rulia.endWithException(error.message || String(error))
  }
}

async function getChapterArchive (chapterReferenceValue = '') {
  try {
    const chapter = JSON.parse(chapterReferenceValue)
    if (!chapter || !chapter.archiveUrl || !/^https?:\/\//i.test(chapter.archiveUrl)) {
      throw new Error('Invalid Talebook chapter archive URL')
    }
    window.Rulia.endWithResult({ archiveUrl: chapter.archiveUrl })
  } catch (error) {
    window.Rulia.endWithException(error.message || String(error))
  }
}

async function getChapterImageList () {
  window.Rulia.endWithException('Talebook comics use archive reading. Please update Rulia to a version that supports getChapterArchive')
}

function getImageUrl (imageUrl = '') {
  window.Rulia.endWithResult(imageUrl)
}
