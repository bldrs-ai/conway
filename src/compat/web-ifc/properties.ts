/* eslint-disable */
import {
  IfcAPI,
} from './ifc_api'

import { IncludeProperties, PropertyReadOptions, SpatialStructureOptions } from './properties_passthrough'
import { IfcTypesMap } from './types-map'
import { foreignTypeName } from './ifc4x3_foreign_lines'

export class Properties {

  private types: any

  constructor(private api: IfcAPI) {
  }

  getIfcType(type: number) {
    // The map is web-ifc 0.0.35's, which lacks most ADD2 keywords; a
    // foreign IFC4X3 record's code is named by its own layout.
    return IfcTypesMap[type] ?? foreignTypeName(type)
  }

  // `options` (conway extension): see PropertyReadOptions. By default a
  // recursive read leaves geometry representations as handles.
  async getItemProperties(modelID: number, id: number, recursive = false, options?: PropertyReadOptions) {
    return await this.api.getPassthrough( modelID )?.properties.getItemProperties(id, recursive, options)
  }

  async getPropertySets(modelID: number, elementID: number, recursive = false, options?: PropertyReadOptions) {
    return await this.api.getPassthrough( modelID )?.properties.getPropertySets( elementID, recursive, options )
  }

  async getTypeProperties(modelID: number, elementID: number, recursive = false, options?: PropertyReadOptions) {
    return await this.api.getPassthrough( modelID )?.properties.getTypeProperties( elementID, recursive, options )
  }

  async getMaterialsProperties(modelID: number, elementID: number, recursive = false, options?: PropertyReadOptions) {
    return await this.api.getPassthrough( modelID )?.properties.getMaterialsProperties( elementID, recursive, options )
  }

  async getSpatialStructure(
      modelID: number,
      includeProperties?: IncludeProperties,
      options?: SpatialStructureOptions ) {

    return await this.api.getPassthrough( modelID )?.properties
        .getSpatialStructure( includeProperties, options )
  }

  async getAllItemsOfType(modelID: number, type: number, verbose: boolean) {
    
    return await this.api.getPassthrough( modelID )?.properties.getAllItemsOfType( type, verbose )
  }
}