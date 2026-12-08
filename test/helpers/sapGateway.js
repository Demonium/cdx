const http = require('node:http')

/** Faux SAP Gateway local (tests) : catalogues OData V2 / V4 et $metadata, en Basic auth. */
const USER = 'DEVELOPER'
const PASSWORD = 'test-only-password'
const CLIENT = '100'

const V2_CATALOG = '/sap/opu/odata/IWFND/CATALOGSERVICE;v=2/ServiceCollection'
const V4_CATALOG = '/sap/opu/odata4/iwfnd/config/default/iwfnd/catalog/0002/ServiceGroups'
const V4_SERVICE = '/sap/opu/odata4/sap/zui_travel/srvd/sap/zui_travel_o4/0001/'

const EDMX_V2 = `<?xml version="1.0" encoding="utf-8"?>
<edmx:Edmx Version="1.0" xmlns:edmx="http://schemas.microsoft.com/ado/2007/06/edmx" xmlns:m="http://schemas.microsoft.com/ado/2007/08/dataservices/metadata">
  <edmx:DataServices m:DataServiceVersion="2.0">
    <Schema Namespace="ZSALES_SRV" xmlns="http://schemas.microsoft.com/ado/2008/09/edm">
      <EntityType Name="Order">
        <Key><PropertyRef Name="OrderID"/></Key>
        <Property Name="OrderID" Type="Edm.String" Nullable="false" MaxLength="10"/>
        <Property Name="Amount" Type="Edm.Decimal" Precision="15" Scale="2"/>
        <NavigationProperty Name="to_Items" Relationship="ZSALES_SRV.assoc_Order_Items" FromRole="FromRole_Order" ToRole="ToRole_Items"/>
      </EntityType>
      <EntityType Name="OrderItem">
        <Key><PropertyRef Name="OrderID"/><PropertyRef Name="ItemNo"/></Key>
        <Property Name="OrderID" Type="Edm.String" Nullable="false" MaxLength="10"/>
        <Property Name="ItemNo" Type="Edm.String" Nullable="false" MaxLength="6"/>
        <Property Name="Quantity" Type="Edm.Int32"/>
        <NavigationProperty Name="to_Order" Relationship="ZSALES_SRV.assoc_Order_Items" FromRole="ToRole_Items" ToRole="FromRole_Order"/>
      </EntityType>
      <Association Name="assoc_Order_Items">
        <End Type="ZSALES_SRV.Order" Multiplicity="1" Role="FromRole_Order"/>
        <End Type="ZSALES_SRV.OrderItem" Multiplicity="*" Role="ToRole_Items"/>
      </Association>
      <EntityContainer Name="ZSALES_SRV_Entities" m:IsDefaultEntityContainer="true">
        <EntitySet Name="Orders" EntityType="ZSALES_SRV.Order"/>
        <EntitySet Name="OrderItems" EntityType="ZSALES_SRV.OrderItem"/>
        <AssociationSet Name="assoc_Order_Items_set" Association="ZSALES_SRV.assoc_Order_Items">
          <End EntitySet="Orders" Role="FromRole_Order"/>
          <End EntitySet="OrderItems" Role="ToRole_Items"/>
        </AssociationSet>
      </EntityContainer>
    </Schema>
  </edmx:DataServices>
</edmx:Edmx>`

const EDMX_V4 = `<?xml version="1.0" encoding="utf-8"?>
<edmx:Edmx Version="4.0" xmlns:edmx="http://docs.oasis-open.org/odata/ns/edmx">
  <edmx:DataServices>
    <Schema Namespace="com.sap.gateway.srvd.zui_travel_o4.v0001" xmlns="http://docs.oasis-open.org/odata/ns/edm">
      <EntityType Name="TravelType">
        <Key><PropertyRef Name="TravelID"/></Key>
        <Property Name="TravelID" Type="Edm.String" Nullable="false" MaxLength="8"/>
      </EntityType>
      <EntityContainer Name="Container">
        <EntitySet Name="Travel" EntityType="com.sap.gateway.srvd.zui_travel_o4.v0001.TravelType"/>
      </EntityContainer>
    </Schema>
  </edmx:DataServices>
</edmx:Edmx>`

function v2Catalog(base) {
  const service = (name, description) => ({
    ID: `${name}_0001`,
    TechnicalServiceName: name,
    TechnicalServiceVersion: 1,
    Title: name,
    Description: description,
    ServiceUrl: `${base}/sap/opu/odata/sap/${name}`
  })
  return {
    d: { results: [service('ZSALES_SRV', 'Commandes de vente'), service('ZSTOCK_SRV', 'Stocks')] }
  }
}

const V4_CATALOG_BODY = {
  value: [
    {
      GroupId: 'ZUI_TRAVEL',
      DefaultSystem: {
        Services: [
          {
            ServiceId: 'ZUI_TRAVEL_O4',
            ServiceVersion: '0001',
            ServiceUrl: V4_SERVICE,
            Description: 'Voyages (RAP)'
          }
        ]
      }
    }
  ]
}

const authorized = (req) =>
  req.headers.authorization === `Basic ${Buffer.from(`${USER}:${PASSWORD}`).toString('base64')}`

function send(res, status, body, type = 'application/json') {
  res.writeHead(status, { 'content-type': type })
  res.end(typeof body === 'string' ? body : JSON.stringify(body))
}

/** Démarre le serveur ; `options.v4 = false` simule un système sans catalogue V4 (404). */
async function startGateway(options = { v4: true }) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost')
    if (!authorized(req)) return send(res, 401, { error: 'unauthorized' })
    if (url.searchParams.get('sap-client') !== CLIENT) return send(res, 400, { error: 'client' })
    const base = `http://127.0.0.1:${server.address().port}`
    const routes = {
      [V2_CATALOG]: () => send(res, 200, v2Catalog(base)),
      [V4_CATALOG]: () =>
        options.v4 ? send(res, 200, V4_CATALOG_BODY) : send(res, 404, { error: 'no v4' }),
      '/sap/opu/odata/sap/ZSALES_SRV/$metadata': () => send(res, 200, EDMX_V2, 'application/xml'),
      '/sap/opu/odata/sap/ZSTOCK_SRV/$metadata': () => send(res, 200, EDMX_V2, 'application/xml'),
      [`${V4_SERVICE}$metadata`]: () => send(res, 200, EDMX_V4, 'application/xml')
    }
    const route = routes[decodeURIComponent(url.pathname)]
    return route ? route() : send(res, 404, { error: 'not found' })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((resolve) => server.close(resolve))
  }
}

module.exports = { startGateway, USER, PASSWORD, CLIENT }
