import { ALL, GET } from './coingecko/[...path].js'

export default {
  fetch(request: Request): Promise<Response> | Response {
    if (request.method !== 'GET') return ALL()
    const url = new URL(request.url)
    if (!url.pathname.startsWith('/api/coingecko/')) {
      const endpoint = url.searchParams.get('_endpoint') ?? ''
      if (!/^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/.test(endpoint)) return Response.json({ error: 'Invalid endpoint' }, { status: 400 })
      url.pathname = `/api/coingecko/${endpoint}`
    }
    url.searchParams.delete('_endpoint')
    // Vercel forwards the named rewrite capture as an additional query field.
    url.searchParams.delete('endpoint')
    return GET(new Request(url, request))
  },
}
