'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const vm = require('node:vm')

const pluginCode = fs.readFileSync(path.join(__dirname, 'index.js'), 'utf8')

function createRuntime ({ baseUrl = 'https://books.example.com/', httpRequest } = {}) {
  const storage = new Map()
  const context = {
    URL,
    URLSearchParams,
    window: {
      Rulia: {
        getUserConfig: () => ({ baseUrl }),
        httpRequest: httpRequest || (async () => JSON.stringify({ err: 'ok' })),
        sessionStorage: {
          getItem: key => storage.get(key),
          setItem: (key, value) => storage.set(key, value)
        },
        endWithResult: () => {},
        endWithException: () => {}
      }
    }
  }
  vm.createContext(context)
  vm.runInContext(pluginCode, context)
  return context
}

function invoke (context, functionName, ...args) {
  return new Promise((resolve, reject) => {
    context.window.Rulia.endWithResult = resolve
    context.window.Rulia.endWithException = message => reject(new Error(message))
    Promise.resolve(context[functionName](...args)).catch(reject)
  })
}

test('getMangaList scans and paginates only Talebook comics', async () => {
  const requests = []
  const books = [
    { id: 5, title: 'Comic A', media_type: 'comic', img: '/get/cover/5.jpg' },
    { id: 4, title: 'Novel', media_type: 'ebook', img: '/get/cover/4.jpg' },
    { id: 3, title: 'Comic B', media_type: 'comic', img: '/get/cover/3.jpg' },
    { id: 2, title: 'Audio', media_type: 'audiobook', img: '/get/cover/2.jpg' },
    { id: 1, title: 'Comic C', media_type: 'comic', img: '/get/cover/1.jpg' }
  ]
  const context = createRuntime({
    httpRequest: async request => {
      requests.push(request)
      return JSON.stringify({ err: 'ok', total: books.length, books })
    }
  })

  const firstPage = await invoke(context, 'getMangaList', 1, 2, '')
  const secondPage = await invoke(context, 'getMangaList', 2, 2, '')

  assert.deepEqual(Array.from(firstPage.list, item => item.title), ['Comic A', 'Comic B'])
  assert.deepEqual(Array.from(secondPage.list, item => item.title), ['Comic C'])
  assert.equal(firstPage.list[0].coverUrl, 'https://books.example.com/get/cover/5.jpg')
  assert.deepEqual(JSON.parse(firstPage.list[0].url), { bookId: 5 })
  assert.equal(requests.length, 1, 'the second page should reuse the session cache')
  assert.equal(requests[0].url, 'https://books.example.com/api/library')
})

test('getMangaList uses the Talebook search API for keywords', async () => {
  let captured
  const context = createRuntime({
    httpRequest: async request => {
      captured = request
      return JSON.stringify({
        err: 'ok',
        total: 1,
        books: [{ id: 8, title: 'Search Hit', media_type: 'comic', img: '/get/cover/8.jpg' }]
      })
    }
  })

  const result = await invoke(context, 'getMangaList', '1', '10', 'robot')
  const query = new URLSearchParams(captured.payload)

  assert.equal(captured.url, 'https://books.example.com/api/search')
  assert.equal(query.get('name'), 'robot')
  assert.equal(query.get('start'), '0')
  assert.deepEqual(Array.from(result.list, item => item.title), ['Search Hit'])
})

test('getMangaData maps supported Talebook files to archive chapters', async () => {
  const context = createRuntime({
    httpRequest: async request => {
      assert.equal(request.url, 'https://books.example.com/api/book/42')
      return JSON.stringify({
        err: 'ok',
        book: {
          id: 42,
          title: 'Robot Adventures',
          author: 'Ada',
          series: 'Robots',
          tag: 'Sci-Fi / Comic',
          comments: '<p>Hello &amp; welcome.</p>',
          img: '/get/cover/42.jpg',
          files: [
            { format: 'PDF', href: '/api/book/42.PDF' },
            { format: 'RAR', href: '/api/book/42.RAR' },
            { format: 'CBZ', href: '/api/book/42.CBZ' }
          ]
        }
      })
    }
  })

  const result = await invoke(context, 'getMangaData', JSON.stringify({ bookId: 42 }))

  assert.equal(result.title, 'Robot Adventures')
  assert.equal(result.coverUrl, 'https://books.example.com/get/cover/42.jpg')
  assert.match(result.description, /Author: Ada/)
  assert.match(result.description, /Hello & welcome\./)
  assert.deepEqual(Array.from(result.chapterList, item => item.title), [
    'Robot Adventures (CBZ)',
    'Robot Adventures (RAR)'
  ])
  assert.deepEqual(JSON.parse(result.chapterList[0].url), {
    archiveUrl: 'https://books.example.com/api/book/42.CBZ',
    format: 'CBZ'
  })
})

test('getChapterArchive returns the downloadable Talebook URL', async () => {
  const context = createRuntime()
  const result = await invoke(context, 'getChapterArchive', JSON.stringify({
    archiveUrl: 'https://books.example.com/api/book/42.CBZ',
    format: 'CBZ'
  }))

  assert.deepEqual({ ...result }, {
    archiveUrl: 'https://books.example.com/api/book/42.CBZ'
  })
})

test('configuration and unsupported-format failures are actionable', async () => {
  const missingConfig = createRuntime({ baseUrl: '' })
  await assert.rejects(
    invoke(missingConfig, 'getMangaList', 1, 10, ''),
    /provide the Talebook Base URL/
  )

  const noArchive = createRuntime({
    httpRequest: async () => JSON.stringify({
      err: 'ok',
      book: { id: 9, title: 'EPUB Comic', files: [{ format: 'EPUB', href: '/api/book/9.EPUB' }] }
    })
  })
  await assert.rejects(
    invoke(noArchive, 'getMangaData', JSON.stringify({ bookId: 9 })),
    /no supported CBZ, CBR, ZIP or RAR archive/
  )
})
