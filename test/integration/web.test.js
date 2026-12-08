const { compileCds } = require('../../src/core/cdsRunner')
const { buildManifest, mergeManifest, appIdFor } = require('../../src/web/manifest')
const { humanize } = require('../../src/web/model')
const { createProject, removeProject, runCli, read, exists, write } = require('../helpers/project')

describe('manifest Fiori elements', () => {
  it('construit routes / cibles et fusionne sans perdre les réglages manuels', () => {
    const entities = [{ name: 'Products' }, { name: 'Orders' }]
    const generated = buildManifest({ appId: 'shop.app', uri: '/shop/', entities })
    const routing = generated['sap.ui5'].routing
    expect(routing.routes.map((r) => r.name)).toEqual([
      'ProductsList',
      'ProductsObjectPage',
      'OrdersList',
      'OrdersObjectPage'
    ])
    expect(routing.routes[0].pattern).toBe(':?query:')
    expect(routing.routes[2].pattern).toBe('Orders:?query:')
    expect(routing.targets.OrdersList.options.settings.contextPath).toBe('/Orders')
    expect(routing.targets.OrdersList.options.settings.initialLoad).toBe('Enabled')
    expect(generated['sap.app'].dataSources.mainService.uri).toBe('/shop/')

    const edited = JSON.parse(JSON.stringify(generated))
    edited['sap.app'].title = 'Mon titre'
    edited['sap.ui5'].rootView = { viewName: 'x' }
    const regenerated = buildManifest({
      appId: 'shop.app',
      uri: '/new/',
      entities: [{ name: 'Items' }]
    })
    const merged = mergeManifest(edited, regenerated)
    expect(merged['sap.app'].title).toBe('Mon titre')
    expect(merged['sap.ui5'].rootView).toEqual({ viewName: 'x' })
    expect(merged['sap.app'].dataSources.mainService.uri).toBe('/new/')
    expect(Object.keys(merged['sap.ui5'].routing.targets)).toEqual(['ItemsList', 'ItemsObjectPage'])
  })

  it('dérive un identifiant d’app valide et des libellés lisibles', () => {
    expect(appIdFor('product-management', 'shop')).toBe('productmanagement.shop')
    expect(appIdFor('1abc', '2x')).toBe('app1abc.s2x')
    expect(humanize('unitPrice')).toBe('Unit Price')
  })
})

describe('cdx web generate / update', () => {
  it('génère l’app d’un service, compile, reste idempotent et suit le schéma', async () => {
    const root = createProject('web')
    try {
      await runCli(root, ['init'])
      const service = ['g', 'cds-service', 'ShopService', '--entities', 'Products']
      expect((await runCli(root, service)).status).toBe(0)

      const result = await runCli(root, ['web', 'generate'])
      expect(result.status).toBe(0)
      const files = [
        'app/shop/annotations.cds',
        'app/shop/annotations.custom.cds',
        'app/shop/index.cds',
        'app/index.cds',
        'app/shop/webapp/manifest.json',
        'app/shop/webapp/Component.js',
        'app/shop/webapp/index.html',
        'app/shop/webapp/i18n/i18n.properties'
      ]
      files.forEach((file) => expect(exists(root, file)).toBe(true))

      // sans hauteur 100 %, Fiori elements se rend mais reste invisible (page blanche)
      const html = read(root, 'app/shop/webapp/index.html')
      expect(html).toContain('data-height="100%"')
      expect(html).toMatch(/<body[^>]*height: 100%/)
      const annotations = read(root, 'app/shop/annotations.cds')
      expect(annotations).toContain('annotate ShopService.Products with @(')
      expect(annotations).toContain('UI.LineItem: [')
      expect(annotations).toContain('UI.FieldGroup #General: { Data: [')
      expect(annotations).toContain('UI.FieldGroup #Admin')
      expect(annotations).toContain('annotate ShopService.Products with @odata.draft.enabled;')
      expect(annotations).not.toMatch(/Value: ID\b/)
      expect(read(root, 'app/index.cds')).toContain("using from './shop';")
      expect(read(root, 'app/shop/index.cds')).toContain("using from './annotations';")
      const manifest = JSON.parse(read(root, 'app/shop/webapp/manifest.json'))
      expect(manifest['sap.app'].dataSources.mainService.uri).toBe('/shop/')
      expect(manifest['sap.ui5'].routing.targets.ProductsList.name).toBe(
        'sap.fe.templates.ListReport'
      )
      expect(compileCds(root)).toMatchObject({ ok: true })

      expect((await runCli(root, ['web', 'update', '--check'])).status).toBe(0)

      write(root, 'app/shop/annotations.custom.cds', '// perso\n')
      const edited = { ...manifest, 'sap.app': { ...manifest['sap.app'], title: 'Boutique' } }
      write(root, 'app/shop/webapp/manifest.json', JSON.stringify(edited))
      const schema = read(root, 'db/schema.cds')
      const stock = '  stock       : Integer default 0;'
      const currency = "  currency    : String(3) default 'EUR';"
      write(root, 'db/schema.cds', schema.replace(stock, `${stock}\n${currency}`))

      expect((await runCli(root, ['web', 'update', '--check'])).status).not.toBe(0)
      expect((await runCli(root, ['web', 'update'])).status).toBe(0)
      expect(read(root, 'app/shop/annotations.cds')).toContain('Value: currency')
      expect(read(root, 'app/shop/annotations.custom.cds')).toBe('// perso\n')
      const updated = JSON.parse(read(root, 'app/shop/webapp/manifest.json'))
      expect(updated['sap.app'].title).toBe('Boutique')
      expect(compileCds(root)).toMatchObject({ ok: true })
      expect((await runCli(root, ['web', 'update', '--check'])).status).toBe(0)
    } finally {
      removeProject(root)
    }
  })

  it('une app par service, filtre --service, --no-draft, et erreur sans service', async () => {
    const root = createProject('web-multi')
    try {
      await runCli(root, ['init'])
      expect((await runCli(root, ['web', 'generate'])).status).not.toBe(0)

      await runCli(root, ['g', 'cds-service', 'ShopService', '--entities', 'Products'])
      await runCli(root, ['g', 'cds-service', 'AdminService', '--entities', 'Products'])
      const only = await runCli(root, [
        'web',
        'generate',
        '--service',
        'AdminService',
        '--no-draft'
      ])
      expect(only.status).toBe(0)
      expect(exists(root, 'app/admin/annotations.cds')).toBe(true)
      expect(exists(root, 'app/shop')).toBe(false)
      expect(read(root, 'app/admin/annotations.cds')).not.toContain('@odata.draft.enabled')

      expect((await runCli(root, ['web', 'generate'])).status).toBe(0)
      expect(exists(root, 'app/shop/webapp/manifest.json')).toBe(true)
      const index = read(root, 'app/index.cds')
      expect(index).toContain("using from './admin';")
      expect(index).toContain("using from './shop';")
      expect(compileCds(root)).toMatchObject({ ok: true })
    } finally {
      removeProject(root)
    }
  })
})
