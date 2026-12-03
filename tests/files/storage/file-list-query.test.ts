import { expect, it } from 'vitest'
import { fileListQuery } from '#core/server/utils/file-list-query'

it('preserves ordered file sort criteria for a paginated search', () => {
  expect(fileListQuery({ q: '名单', sort: 'bytes:desc,name:asc', page: '2' })).toMatchObject({
    q: '名单', page: 2, sort: 'bytes:desc,name:asc',
  })
})
