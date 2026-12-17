/* This is generated code, don't modify. Regenerate with
 * `python3 -I scripts/gen_ifc4x3_version_layouts.py <IfcOpenShell checkout>`
 * from IfcOpenShell 90427e1b67241aced3377a22bdb479c5c1c3b4cc's schema definitions. */
import { Ifc4x3VersionLayouts } from '../ifc4x3_versions'

const VERSION_LAYOUTS: Ifc4x3VersionLayouts = {
  "IFC4X3_RC1": {
    "IFCALIGNMENT": {
      "fields": 9,
      "referenceFields": 8,
      "rules": [
        {
          "field": 7,
          "rule": "syntax",
          "token": ".",
          "optional": true,
          "why": "Axis is PredefinedType in IFC4X3_ADD2"
        },
        {
          "field": 8,
          "rule": "absent",
          "why": "PredefinedType has no IFC4X3_ADD2 counterpart"
        }
      ]
    },
    "IFCANNOTATION": {
      "fields": 8,
      "referenceFields": 8,
      "rules": [
        {
          "field": 7,
          "rule": "values",
          "values": [
            "ASBUILTAREA",
            "ASBUILTLINE",
            "ASBUILTPOINT",
            "ASSUMEDAREA",
            "ASSUMEDLINE",
            "ASSUMEDPOINT",
            "NON_PHYSICAL_SIGNAL",
            "SUPERELEVATIONEVENT",
            "WIDTHEVENT"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCAUDIOVISUALAPPLIANCE": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "values",
          "values": [
            "RAILWAY_COMMUNICATION_TERMINAL"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCAUDIOVISUALAPPLIANCETYPE": {
      "fields": 10,
      "referenceFields": 10,
      "rules": [
        {
          "field": 9,
          "rule": "values",
          "values": [
            "RAILWAY_COMMUNICATION_TERMINAL"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCBEAMSTANDARDCASE": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "values",
          "values": [
            "CORNICE",
            "DIAPHRAGM",
            "EDGEBEAM",
            "GIRDER_SEGMENT",
            "HATSTONE",
            "PIERCAP"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCBRIDGEPART": {
      "fields": 11,
      "referenceFields": 11,
      "rules": [
        {
          "field": 9,
          "rule": "keywords",
          "values": [
            "IFCBRIDGEPARTTYPEENUM",
            "IFCFACILITYPARTCOMMONTYPEENUM",
            "IFCMARINEPARTTYPEENUM",
            "IFCRAILWAYPARTTYPEENUM",
            "IFCROADPARTTYPEENUM"
          ],
          "why": "PredefinedType admits types IFC4X3_ADD2's UsageType does not"
        },
        {
          "field": 10,
          "rule": "values",
          "values": [
            "LATERAL",
            "LONGITUDINAL",
            "REGION",
            "VERTICAL"
          ],
          "why": "UsageType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCBUILDINGSYSTEM": {
      "fields": 7,
      "referenceFields": 7,
      "rules": [
        {
          "field": 5,
          "rule": "values",
          "values": [
            "EROSIONPREVENTION",
            "PRESTRESSING",
            "REINFORCING"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCBUILTSYSTEM": {
      "fields": 7,
      "referenceFields": 7,
      "rules": [
        {
          "field": 5,
          "rule": "values",
          "values": [
            "MOORINGSYSTEM"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCCOLUMNSTANDARDCASE": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "values",
          "values": [
            "PIERSTEM",
            "PIERSTEM_SEGMENT",
            "STANDCOLUMN"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCCOMMUNICATIONSAPPLIANCE": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "values",
          "values": [
            "INTELLIGENT_PERIPHERAL",
            "IP_NETWORK_EQUIPMENT",
            "OPTICAL_NETWORK_UNIT"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCCOMMUNICATIONSAPPLIANCETYPE": {
      "fields": 10,
      "referenceFields": 10,
      "rules": [
        {
          "field": 9,
          "rule": "values",
          "values": [
            "INTELLIGENT_PERIPHERAL",
            "IP_NETWORK_EQUIPMENT",
            "OPTICAL_NETWORK_UNIT"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCDERIVEDUNIT": {
      "fields": 3,
      "referenceFields": 4,
      "rules": []
    },
    "IFCDOORSTANDARDCASE": {
      "fields": 13,
      "referenceFields": 13,
      "rules": [
        {
          "field": 10,
          "rule": "values",
          "values": [
            "BOOM_BARRIER",
            "TURNSTILE"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCFACILITYPART": {
      "fields": 11,
      "referenceFields": 10,
      "rules": [
        {
          "field": 9,
          "rule": "keywords",
          "values": [
            "IFCBRIDGEPARTTYPEENUM",
            "IFCFACILITYPARTCOMMONTYPEENUM",
            "IFCMARINEPARTTYPEENUM",
            "IFCRAILWAYPARTTYPEENUM",
            "IFCROADPARTTYPEENUM"
          ],
          "why": "PredefinedType admits types IFC4X3_ADD2's UsageType does not"
        },
        {
          "field": 10,
          "rule": "absent",
          "why": "UsageType has no IFC4X3_ADD2 counterpart"
        }
      ],
      "abstractInReference": true
    },
    "IFCFIXEDREFERENCESWEPTAREASOLID": {
      "fields": 6,
      "referenceFields": 6,
      "rules": [
        {
          "field": 3,
          "rule": "typed",
          "why": "StartParam is a select in IFC4X3_ADD2, which must name the value's type",
          "ifc4": true
        },
        {
          "field": 4,
          "rule": "typed",
          "why": "EndParam is a select in IFC4X3_ADD2, which must name the value's type",
          "ifc4": true
        }
      ]
    },
    "IFCIMPACTPROTECTIONDEVICE": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "keywords",
          "values": [
            "IFCVIBRATIONDAMPERTYPEENUM",
            "IFCVIBRATIONISOLATORTYPEENUM"
          ],
          "why": "PredefinedType admits types IFC4X3_ADD2's PredefinedType does not"
        }
      ]
    },
    "IFCIMPACTPROTECTIONDEVICETYPE": {
      "fields": 10,
      "referenceFields": 10,
      "rules": [
        {
          "field": 9,
          "rule": "keywords",
          "values": [
            "IFCVIBRATIONDAMPERTYPEENUM",
            "IFCVIBRATIONISOLATORTYPEENUM"
          ],
          "why": "PredefinedType admits types IFC4X3_ADD2's PredefinedType does not"
        }
      ]
    },
    "IFCKERB": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "absent",
          "why": "Mountable is PredefinedType in IFC4X3_ADD2"
        }
      ]
    },
    "IFCKERBTYPE": {
      "fields": 10,
      "referenceFields": 10,
      "rules": [
        {
          "field": 9,
          "rule": "never",
          "why": "Mountable is PredefinedType in IFC4X3_ADD2"
        }
      ]
    },
    "IFCLINEARPLACEMENT": {
      "fields": 5,
      "referenceFields": 3,
      "rules": [
        {
          "field": 1,
          "rule": "never",
          "why": "PlacementMeasuredAlong is RelativePlacement in IFC4X3_ADD2"
        },
        {
          "field": 3,
          "rule": "absent",
          "why": "Orientation has no IFC4X3_ADD2 counterpart"
        },
        {
          "field": 4,
          "rule": "absent",
          "why": "CartesianPosition has no IFC4X3_ADD2 counterpart"
        }
      ]
    },
    "IFCLINEARPOSITIONINGELEMENT": {
      "fields": 8,
      "referenceFields": 7,
      "rules": [
        {
          "field": 7,
          "rule": "absent",
          "why": "Axis has no IFC4X3_ADD2 counterpart"
        }
      ]
    },
    "IFCMARINEFACILITY": {
      "fields": 10,
      "referenceFields": 10,
      "rules": [
        {
          "field": 9,
          "rule": "values",
          "values": [
            "EMBANKMENT"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCMEMBERSTANDARDCASE": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "values",
          "values": [
            "ARCH_SEGMENT",
            "STAY_CABLE",
            "STIFFENING_RIB",
            "STRUCTURALCABLE",
            "SUSPENDER",
            "SUSPENSION_CABLE",
            "TIEBAR"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCMOBILETELECOMMUNICATIONSAPPLIANCE": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "values",
          "values": [
            "REMOTE_RADIO_UNIT"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCMOBILETELECOMMUNICATIONSAPPLIANCETYPE": {
      "fields": 10,
      "referenceFields": 10,
      "rules": [
        {
          "field": 9,
          "rule": "values",
          "values": [
            "REMOTE_RADIO_UNIT"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCOPENCROSSPROFILEDEF": {
      "fields": 6,
      "referenceFields": 7,
      "rules": []
    },
    "IFCPAVEMENT": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "absent",
          "why": "Flexible is PredefinedType in IFC4X3_ADD2"
        }
      ]
    },
    "IFCPAVEMENTTYPE": {
      "fields": 10,
      "referenceFields": 10,
      "rules": [
        {
          "field": 9,
          "rule": "never",
          "why": "Flexible is PredefinedType in IFC4X3_ADD2"
        }
      ]
    },
    "IFCPLATESTANDARDCASE": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "values",
          "values": [
            "BASE_PLATE",
            "COVER_PLATE",
            "FLANGE_PLATE",
            "GUSSET_PLATE",
            "SPLICE_PLATE",
            "STIFFENER_PLATE",
            "WEB_PLATE"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCRAILWAY": {
      "fields": 9,
      "referenceFields": 10,
      "rules": []
    },
    "IFCREFERENT": {
      "fields": 9,
      "referenceFields": 8,
      "rules": [
        {
          "field": 8,
          "rule": "absent",
          "why": "RestartDistance has no IFC4X3_ADD2 counterpart"
        }
      ]
    },
    "IFCRELASSIGNSTOACTOR": {
      "fields": 8,
      "referenceFields": 8,
      "rules": [
        {
          "field": 5,
          "rule": "absent",
          "why": "RelatedObjectsType is RelatedObjectsType in IFC4X3_ADD2",
          "ifc4": true
        }
      ]
    },
    "IFCRELASSIGNSTOCONTROL": {
      "fields": 7,
      "referenceFields": 7,
      "rules": [
        {
          "field": 5,
          "rule": "absent",
          "why": "RelatedObjectsType is RelatedObjectsType in IFC4X3_ADD2",
          "ifc4": true
        }
      ]
    },
    "IFCRELASSIGNSTOGROUP": {
      "fields": 7,
      "referenceFields": 7,
      "rules": [
        {
          "field": 5,
          "rule": "absent",
          "why": "RelatedObjectsType is RelatedObjectsType in IFC4X3_ADD2",
          "ifc4": true
        }
      ]
    },
    "IFCRELASSIGNSTOGROUPBYFACTOR": {
      "fields": 8,
      "referenceFields": 8,
      "rules": [
        {
          "field": 5,
          "rule": "absent",
          "why": "RelatedObjectsType is RelatedObjectsType in IFC4X3_ADD2",
          "ifc4": true
        }
      ]
    },
    "IFCRELASSIGNSTOPROCESS": {
      "fields": 8,
      "referenceFields": 8,
      "rules": [
        {
          "field": 5,
          "rule": "absent",
          "why": "RelatedObjectsType is RelatedObjectsType in IFC4X3_ADD2",
          "ifc4": true
        }
      ]
    },
    "IFCRELASSIGNSTOPRODUCT": {
      "fields": 7,
      "referenceFields": 7,
      "rules": [
        {
          "field": 5,
          "rule": "absent",
          "why": "RelatedObjectsType is RelatedObjectsType in IFC4X3_ADD2",
          "ifc4": true
        }
      ]
    },
    "IFCRELASSIGNSTORESOURCE": {
      "fields": 7,
      "referenceFields": 7,
      "rules": [
        {
          "field": 5,
          "rule": "absent",
          "why": "RelatedObjectsType is RelatedObjectsType in IFC4X3_ADD2",
          "ifc4": true
        }
      ]
    },
    "IFCRELINTERFERESELEMENTS": {
      "fields": 9,
      "referenceFields": 10,
      "rules": []
    },
    "IFCROAD": {
      "fields": 9,
      "referenceFields": 10,
      "rules": []
    },
    "IFCSECTIONEDSOLIDHORIZONTAL": {
      "fields": 4,
      "referenceFields": 3,
      "rules": [
        {
          "field": 3,
          "rule": "absent",
          "why": "FixedAxisVertical has no IFC4X3_ADD2 counterpart"
        }
      ]
    },
    "IFCSECTIONEDSURFACE": {
      "fields": 4,
      "referenceFields": 3,
      "rules": [
        {
          "field": 3,
          "rule": "absent",
          "why": "FixedAxisVertical has no IFC4X3_ADD2 counterpart"
        }
      ]
    },
    "IFCSLABELEMENTEDCASE": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "values",
          "values": [
            "APPROACH_SLAB",
            "PAVING",
            "SIDEWALK",
            "TRACKSLAB",
            "WEARING"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCSLABSTANDARDCASE": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "values",
          "values": [
            "APPROACH_SLAB",
            "PAVING",
            "SIDEWALK",
            "TRACKSLAB",
            "WEARING"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCSURFACECURVESWEPTAREASOLID": {
      "fields": 6,
      "referenceFields": 6,
      "rules": [
        {
          "field": 3,
          "rule": "typed",
          "why": "StartParam is a select in IFC4X3_ADD2, which must name the value's type",
          "ifc4": true
        },
        {
          "field": 4,
          "rule": "typed",
          "why": "EndParam is a select in IFC4X3_ADD2, which must name the value's type",
          "ifc4": true
        }
      ]
    },
    "IFCTRANSPORTELEMENT": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "absent",
          "why": "PredefinedType is PredefinedType in IFC4X3_ADD2"
        }
      ]
    },
    "IFCTRANSPORTELEMENTTYPE": {
      "fields": 10,
      "referenceFields": 10,
      "rules": [
        {
          "field": 9,
          "rule": "never",
          "why": "PredefinedType is PredefinedType in IFC4X3_ADD2"
        }
      ]
    },
    "IFCVIBRATIONDAMPERTYPE": {
      "fields": 10,
      "referenceFields": 10,
      "rules": [
        {
          "field": 9,
          "rule": "present",
          "why": "PredefinedType is optional only here"
        }
      ]
    },
    "IFCVIRTUALELEMENT": {
      "fields": 8,
      "referenceFields": 9,
      "rules": []
    },
    "IFCWALLELEMENTEDCASE": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "values",
          "values": [
            "RETAININGWALL",
            "WAVEWALL"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    }
  },
  "IFC4X3_RC2": {
    "IFCALIGNMENT": {
      "fields": 9,
      "referenceFields": 8,
      "rules": [
        {
          "field": 7,
          "rule": "syntax",
          "token": ".",
          "optional": true,
          "why": "Axis is PredefinedType in IFC4X3_ADD2"
        },
        {
          "field": 8,
          "rule": "absent",
          "why": "PredefinedType has no IFC4X3_ADD2 counterpart"
        }
      ]
    },
    "IFCALIGNMENTCANT": {
      "fields": 9,
      "referenceFields": 8,
      "rules": [
        {
          "field": 8,
          "rule": "absent",
          "why": "Segments has no IFC4X3_ADD2 counterpart"
        }
      ]
    },
    "IFCALIGNMENTCANTSEGMENT": {
      "fields": 10,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "syntax",
          "token": ".",
          "optional": false,
          "why": "SmoothingLength is PredefinedType in IFC4X3_ADD2"
        },
        {
          "field": 9,
          "rule": "absent",
          "why": "PredefinedType has no IFC4X3_ADD2 counterpart"
        }
      ]
    },
    "IFCALIGNMENTHORIZONTAL": {
      "fields": 9,
      "referenceFields": 7,
      "rules": [
        {
          "field": 7,
          "rule": "absent",
          "why": "StartDistAlong has no IFC4X3_ADD2 counterpart"
        },
        {
          "field": 8,
          "rule": "absent",
          "why": "Segments has no IFC4X3_ADD2 counterpart"
        }
      ]
    },
    "IFCALIGNMENTHORIZONTALSEGMENT": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "values",
          "values": [
            "BIQUADRATICPARABOLA",
            "CUBICSPIRAL"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCALIGNMENTVERTICAL": {
      "fields": 8,
      "referenceFields": 7,
      "rules": [
        {
          "field": 7,
          "rule": "absent",
          "why": "Segments has no IFC4X3_ADD2 counterpart"
        }
      ]
    },
    "IFCANNOTATION": {
      "fields": 8,
      "referenceFields": 8,
      "rules": [
        {
          "field": 7,
          "rule": "values",
          "values": [
            "ASBUILTAREA",
            "ASBUILTLINE",
            "ASBUILTPOINT",
            "ASSUMEDAREA",
            "ASSUMEDLINE",
            "ASSUMEDPOINT",
            "NON_PHYSICAL_SIGNAL",
            "SUPERELEVATIONEVENT",
            "WIDTHEVENT"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCAUDIOVISUALAPPLIANCE": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "values",
          "values": [
            "RAILWAY_COMMUNICATION_TERMINAL"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCAUDIOVISUALAPPLIANCETYPE": {
      "fields": 10,
      "referenceFields": 10,
      "rules": [
        {
          "field": 9,
          "rule": "values",
          "values": [
            "RAILWAY_COMMUNICATION_TERMINAL"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCBEAMSTANDARDCASE": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "values",
          "values": [
            "CORNICE",
            "DIAPHRAGM",
            "EDGEBEAM",
            "GIRDER_SEGMENT",
            "HATSTONE",
            "PIERCAP"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCBRIDGEPART": {
      "fields": 11,
      "referenceFields": 11,
      "rules": [
        {
          "field": 9,
          "rule": "keywords",
          "values": [
            "IFCBRIDGEPARTTYPEENUM",
            "IFCFACILITYPARTCOMMONTYPEENUM",
            "IFCMARINEPARTTYPEENUM",
            "IFCRAILWAYPARTTYPEENUM",
            "IFCROADPARTTYPEENUM"
          ],
          "why": "PredefinedType admits types IFC4X3_ADD2's UsageType does not"
        },
        {
          "field": 10,
          "rule": "values",
          "values": [
            "LATERAL",
            "LONGITUDINAL",
            "REGION",
            "VERTICAL"
          ],
          "why": "UsageType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCBUILDINGSYSTEM": {
      "fields": 7,
      "referenceFields": 7,
      "rules": [
        {
          "field": 5,
          "rule": "values",
          "values": [
            "EROSIONPREVENTION",
            "PRESTRESSING",
            "REINFORCING"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCBUILTSYSTEM": {
      "fields": 7,
      "referenceFields": 7,
      "rules": [
        {
          "field": 5,
          "rule": "values",
          "values": [
            "MOORINGSYSTEM"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCCOLUMNSTANDARDCASE": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "values",
          "values": [
            "PIERSTEM",
            "PIERSTEM_SEGMENT",
            "STANDCOLUMN"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCCOMMUNICATIONSAPPLIANCE": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "values",
          "values": [
            "INTELLIGENT_PERIPHERAL",
            "IP_NETWORK_EQUIPMENT",
            "OPTICAL_NETWORK_UNIT"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCCOMMUNICATIONSAPPLIANCETYPE": {
      "fields": 10,
      "referenceFields": 10,
      "rules": [
        {
          "field": 9,
          "rule": "values",
          "values": [
            "INTELLIGENT_PERIPHERAL",
            "IP_NETWORK_EQUIPMENT",
            "OPTICAL_NETWORK_UNIT"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCCURVESEGMENT": {
      "fields": 4,
      "referenceFields": 5,
      "rules": [
        {
          "field": 2,
          "rule": "keywords",
          "values": [
            "IFCNONNEGATIVELENGTHMEASURE"
          ],
          "why": "SegmentLength admits types IFC4X3_ADD2's SegmentStart does not"
        },
        {
          "field": 3,
          "rule": "never",
          "why": "ParentCurve is SegmentLength in IFC4X3_ADD2"
        },
        {
          "field": 4,
          "rule": "never",
          "why": "ParentCurve is required in IFC4X3_ADD2 and absent here"
        }
      ]
    },
    "IFCDERIVEDUNIT": {
      "fields": 3,
      "referenceFields": 4,
      "rules": []
    },
    "IFCDOORSTANDARDCASE": {
      "fields": 13,
      "referenceFields": 13,
      "rules": [
        {
          "field": 10,
          "rule": "values",
          "values": [
            "BOOM_BARRIER",
            "TURNSTILE"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCFACILITYPART": {
      "fields": 11,
      "referenceFields": 10,
      "rules": [
        {
          "field": 9,
          "rule": "keywords",
          "values": [
            "IFCBRIDGEPARTTYPEENUM",
            "IFCFACILITYPARTCOMMONTYPEENUM",
            "IFCMARINEPARTTYPEENUM",
            "IFCRAILWAYPARTTYPEENUM",
            "IFCROADPARTTYPEENUM"
          ],
          "why": "PredefinedType admits types IFC4X3_ADD2's UsageType does not"
        },
        {
          "field": 10,
          "rule": "absent",
          "why": "UsageType has no IFC4X3_ADD2 counterpart"
        }
      ],
      "abstractInReference": true
    },
    "IFCFIXEDREFERENCESWEPTAREASOLID": {
      "fields": 6,
      "referenceFields": 6,
      "rules": [
        {
          "field": 3,
          "rule": "keywords",
          "values": [
            "IFCNONNEGATIVELENGTHMEASURE"
          ],
          "why": "StartParam admits types IFC4X3_ADD2's StartParam does not"
        },
        {
          "field": 4,
          "rule": "keywords",
          "values": [
            "IFCNONNEGATIVELENGTHMEASURE"
          ],
          "why": "EndParam admits types IFC4X3_ADD2's EndParam does not"
        }
      ]
    },
    "IFCGRADIENTCURVE": {
      "fields": 3,
      "referenceFields": 4,
      "rules": [
        {
          "field": 0,
          "rule": "syntax",
          "token": "(",
          "optional": false,
          "why": "BaseCurve is Segments in IFC4X3_ADD2"
        },
        {
          "field": 1,
          "rule": "syntax",
          "token": ".",
          "optional": false,
          "why": "Segments is SelfIntersect in IFC4X3_ADD2"
        },
        {
          "field": 2,
          "rule": "never",
          "why": "EndPoint is BaseCurve in IFC4X3_ADD2"
        }
      ]
    },
    "IFCIMPACTPROTECTIONDEVICE": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "keywords",
          "values": [
            "IFCVIBRATIONDAMPERTYPEENUM",
            "IFCVIBRATIONISOLATORTYPEENUM"
          ],
          "why": "PredefinedType admits types IFC4X3_ADD2's PredefinedType does not"
        }
      ]
    },
    "IFCIMPACTPROTECTIONDEVICETYPE": {
      "fields": 10,
      "referenceFields": 10,
      "rules": [
        {
          "field": 9,
          "rule": "keywords",
          "values": [
            "IFCVIBRATIONDAMPERTYPEENUM",
            "IFCVIBRATIONISOLATORTYPEENUM"
          ],
          "why": "PredefinedType admits types IFC4X3_ADD2's PredefinedType does not"
        }
      ]
    },
    "IFCKERB": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "absent",
          "why": "Mountable is PredefinedType in IFC4X3_ADD2"
        }
      ]
    },
    "IFCKERBTYPE": {
      "fields": 10,
      "referenceFields": 10,
      "rules": [
        {
          "field": 9,
          "rule": "never",
          "why": "Mountable is PredefinedType in IFC4X3_ADD2"
        }
      ]
    },
    "IFCLINEARPLACEMENT": {
      "fields": 5,
      "referenceFields": 3,
      "rules": [
        {
          "field": 1,
          "rule": "never",
          "why": "PlacementMeasuredAlong is RelativePlacement in IFC4X3_ADD2"
        },
        {
          "field": 2,
          "rule": "absent",
          "why": "Distance is CartesianPosition in IFC4X3_ADD2"
        },
        {
          "field": 3,
          "rule": "absent",
          "why": "RelativePlacement has no IFC4X3_ADD2 counterpart"
        },
        {
          "field": 4,
          "rule": "absent",
          "why": "CartesianPosition has no IFC4X3_ADD2 counterpart"
        }
      ]
    },
    "IFCLINEARPOSITIONINGELEMENT": {
      "fields": 8,
      "referenceFields": 7,
      "rules": [
        {
          "field": 7,
          "rule": "absent",
          "why": "Axis has no IFC4X3_ADD2 counterpart"
        }
      ]
    },
    "IFCMARINEFACILITY": {
      "fields": 10,
      "referenceFields": 10,
      "rules": [
        {
          "field": 9,
          "rule": "values",
          "values": [
            "EMBANKMENT"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCMEMBERSTANDARDCASE": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "values",
          "values": [
            "ARCH_SEGMENT",
            "STAY_CABLE",
            "STIFFENING_RIB",
            "STRUCTURALCABLE",
            "SUSPENDER",
            "SUSPENSION_CABLE",
            "TIEBAR"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCMOBILETELECOMMUNICATIONSAPPLIANCE": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "values",
          "values": [
            "REMOTE_RADIO_UNIT"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCMOBILETELECOMMUNICATIONSAPPLIANCETYPE": {
      "fields": 10,
      "referenceFields": 10,
      "rules": [
        {
          "field": 9,
          "rule": "values",
          "values": [
            "REMOTE_RADIO_UNIT"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCOPENCROSSPROFILEDEF": {
      "fields": 6,
      "referenceFields": 7,
      "rules": []
    },
    "IFCPAVEMENT": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "absent",
          "why": "Flexible is PredefinedType in IFC4X3_ADD2"
        }
      ]
    },
    "IFCPAVEMENTTYPE": {
      "fields": 10,
      "referenceFields": 10,
      "rules": [
        {
          "field": 9,
          "rule": "never",
          "why": "Flexible is PredefinedType in IFC4X3_ADD2"
        }
      ]
    },
    "IFCPLATESTANDARDCASE": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "values",
          "values": [
            "BASE_PLATE",
            "COVER_PLATE",
            "FLANGE_PLATE",
            "GUSSET_PLATE",
            "SPLICE_PLATE",
            "STIFFENER_PLATE",
            "WEB_PLATE"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCPOINTBYDISTANCEEXPRESSION": {
      "fields": 5,
      "referenceFields": 5,
      "rules": [
        {
          "field": 0,
          "rule": "keywords",
          "values": [
            "IFCNONNEGATIVELENGTHMEASURE"
          ],
          "why": "DistanceAlong admits types IFC4X3_ADD2's DistanceAlong does not"
        }
      ]
    },
    "IFCRAILWAY": {
      "fields": 9,
      "referenceFields": 10,
      "rules": []
    },
    "IFCREFERENT": {
      "fields": 9,
      "referenceFields": 8,
      "rules": [
        {
          "field": 8,
          "rule": "absent",
          "why": "RestartDistance has no IFC4X3_ADD2 counterpart"
        }
      ]
    },
    "IFCRELASSIGNSTOACTOR": {
      "fields": 8,
      "referenceFields": 8,
      "rules": [
        {
          "field": 5,
          "rule": "absent",
          "why": "RelatedObjectsType is RelatedObjectsType in IFC4X3_ADD2",
          "ifc4": true
        }
      ]
    },
    "IFCRELASSIGNSTOCONTROL": {
      "fields": 7,
      "referenceFields": 7,
      "rules": [
        {
          "field": 5,
          "rule": "absent",
          "why": "RelatedObjectsType is RelatedObjectsType in IFC4X3_ADD2",
          "ifc4": true
        }
      ]
    },
    "IFCRELASSIGNSTOGROUP": {
      "fields": 7,
      "referenceFields": 7,
      "rules": [
        {
          "field": 5,
          "rule": "absent",
          "why": "RelatedObjectsType is RelatedObjectsType in IFC4X3_ADD2",
          "ifc4": true
        }
      ]
    },
    "IFCRELASSIGNSTOGROUPBYFACTOR": {
      "fields": 8,
      "referenceFields": 8,
      "rules": [
        {
          "field": 5,
          "rule": "absent",
          "why": "RelatedObjectsType is RelatedObjectsType in IFC4X3_ADD2",
          "ifc4": true
        }
      ]
    },
    "IFCRELASSIGNSTOPROCESS": {
      "fields": 8,
      "referenceFields": 8,
      "rules": [
        {
          "field": 5,
          "rule": "absent",
          "why": "RelatedObjectsType is RelatedObjectsType in IFC4X3_ADD2",
          "ifc4": true
        }
      ]
    },
    "IFCRELASSIGNSTOPRODUCT": {
      "fields": 7,
      "referenceFields": 7,
      "rules": [
        {
          "field": 5,
          "rule": "absent",
          "why": "RelatedObjectsType is RelatedObjectsType in IFC4X3_ADD2",
          "ifc4": true
        }
      ]
    },
    "IFCRELASSIGNSTORESOURCE": {
      "fields": 7,
      "referenceFields": 7,
      "rules": [
        {
          "field": 5,
          "rule": "absent",
          "why": "RelatedObjectsType is RelatedObjectsType in IFC4X3_ADD2",
          "ifc4": true
        }
      ]
    },
    "IFCRELINTERFERESELEMENTS": {
      "fields": 9,
      "referenceFields": 10,
      "rules": []
    },
    "IFCROAD": {
      "fields": 9,
      "referenceFields": 10,
      "rules": []
    },
    "IFCSECTIONEDSOLIDHORIZONTAL": {
      "fields": 4,
      "referenceFields": 3,
      "rules": [
        {
          "field": 2,
          "rule": "never",
          "why": "CrossSectionPositions is CrossSectionPositions in IFC4X3_ADD2"
        },
        {
          "field": 3,
          "rule": "absent",
          "why": "FixedAxisVertical has no IFC4X3_ADD2 counterpart"
        }
      ]
    },
    "IFCSECTIONEDSURFACE": {
      "fields": 4,
      "referenceFields": 3,
      "rules": [
        {
          "field": 1,
          "rule": "never",
          "why": "CrossSectionPositions is CrossSectionPositions in IFC4X3_ADD2"
        },
        {
          "field": 3,
          "rule": "absent",
          "why": "FixedAxisVertical has no IFC4X3_ADD2 counterpart"
        }
      ]
    },
    "IFCSEGMENTEDREFERENCECURVE": {
      "fields": 3,
      "referenceFields": 4,
      "rules": [
        {
          "field": 0,
          "rule": "syntax",
          "token": "(",
          "optional": false,
          "why": "BaseCurve is Segments in IFC4X3_ADD2"
        },
        {
          "field": 1,
          "rule": "syntax",
          "token": ".",
          "optional": false,
          "why": "Segments is SelfIntersect in IFC4X3_ADD2"
        },
        {
          "field": 2,
          "rule": "never",
          "why": "EndPoint is BaseCurve in IFC4X3_ADD2"
        }
      ]
    },
    "IFCSLABELEMENTEDCASE": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "values",
          "values": [
            "APPROACH_SLAB",
            "PAVING",
            "SIDEWALK",
            "TRACKSLAB",
            "WEARING"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCSLABSTANDARDCASE": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "values",
          "values": [
            "APPROACH_SLAB",
            "PAVING",
            "SIDEWALK",
            "TRACKSLAB",
            "WEARING"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCSURFACECURVESWEPTAREASOLID": {
      "fields": 6,
      "referenceFields": 6,
      "rules": [
        {
          "field": 3,
          "rule": "keywords",
          "values": [
            "IFCNONNEGATIVELENGTHMEASURE"
          ],
          "why": "StartParam admits types IFC4X3_ADD2's StartParam does not"
        },
        {
          "field": 4,
          "rule": "keywords",
          "values": [
            "IFCNONNEGATIVELENGTHMEASURE"
          ],
          "why": "EndParam admits types IFC4X3_ADD2's EndParam does not"
        }
      ]
    },
    "IFCTRANSPORTELEMENT": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "absent",
          "why": "PredefinedType is PredefinedType in IFC4X3_ADD2"
        }
      ]
    },
    "IFCTRANSPORTELEMENTTYPE": {
      "fields": 10,
      "referenceFields": 10,
      "rules": [
        {
          "field": 9,
          "rule": "never",
          "why": "PredefinedType is PredefinedType in IFC4X3_ADD2"
        }
      ]
    },
    "IFCVIBRATIONDAMPERTYPE": {
      "fields": 10,
      "referenceFields": 10,
      "rules": [
        {
          "field": 9,
          "rule": "present",
          "why": "PredefinedType is optional only here"
        }
      ]
    },
    "IFCVIRTUALELEMENT": {
      "fields": 8,
      "referenceFields": 9,
      "rules": []
    },
    "IFCWALLELEMENTEDCASE": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "values",
          "values": [
            "RETAININGWALL",
            "WAVEWALL"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    }
  },
  "IFC4X3_RC3": {
    "IFCALIGNMENTCANTSEGMENT": {
      "fields": 10,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "syntax",
          "token": ".",
          "optional": false,
          "why": "SmoothingLength is PredefinedType in IFC4X3_ADD2"
        },
        {
          "field": 9,
          "rule": "absent",
          "why": "PredefinedType has no IFC4X3_ADD2 counterpart"
        }
      ]
    },
    "IFCALIGNMENTHORIZONTAL": {
      "fields": 8,
      "referenceFields": 7,
      "rules": [
        {
          "field": 7,
          "rule": "absent",
          "why": "StartDistAlong has no IFC4X3_ADD2 counterpart"
        }
      ]
    },
    "IFCALIGNMENTHORIZONTALSEGMENT": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "values",
          "values": [
            "BIQUADRATICPARABOLA",
            "CUBICSPIRAL"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCANNOTATION": {
      "fields": 8,
      "referenceFields": 8,
      "rules": [
        {
          "field": 7,
          "rule": "values",
          "values": [
            "ASBUILTAREA",
            "ASBUILTLINE",
            "ASBUILTPOINT",
            "ASSUMEDAREA",
            "ASSUMEDLINE",
            "ASSUMEDPOINT",
            "NON_PHYSICAL_SIGNAL",
            "SUPERELEVATIONEVENT",
            "WIDTHEVENT"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCAUDIOVISUALAPPLIANCE": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "values",
          "values": [
            "RAILWAY_COMMUNICATION_TERMINAL"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCAUDIOVISUALAPPLIANCETYPE": {
      "fields": 10,
      "referenceFields": 10,
      "rules": [
        {
          "field": 9,
          "rule": "values",
          "values": [
            "RAILWAY_COMMUNICATION_TERMINAL"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCBEAMSTANDARDCASE": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "values",
          "values": [
            "CORNICE",
            "DIAPHRAGM",
            "EDGEBEAM",
            "GIRDER_SEGMENT",
            "HATSTONE",
            "PIERCAP"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCBUILDINGSYSTEM": {
      "fields": 7,
      "referenceFields": 7,
      "rules": [
        {
          "field": 5,
          "rule": "values",
          "values": [
            "EROSIONPREVENTION",
            "PRESTRESSING",
            "REINFORCING"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCBUILTSYSTEM": {
      "fields": 7,
      "referenceFields": 7,
      "rules": [
        {
          "field": 5,
          "rule": "values",
          "values": [
            "MOORINGSYSTEM"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCCLOTHOID": {
      "fields": 2,
      "referenceFields": 2,
      "rules": [
        {
          "field": 0,
          "rule": "present",
          "why": "Position is optional only here"
        }
      ]
    },
    "IFCCOLUMNSTANDARDCASE": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "values",
          "values": [
            "PIERSTEM",
            "PIERSTEM_SEGMENT",
            "STANDCOLUMN"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCCOMMUNICATIONSAPPLIANCE": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "values",
          "values": [
            "INTELLIGENT_PERIPHERAL",
            "IP_NETWORK_EQUIPMENT",
            "OPTICAL_NETWORK_UNIT"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCCOMMUNICATIONSAPPLIANCETYPE": {
      "fields": 10,
      "referenceFields": 10,
      "rules": [
        {
          "field": 9,
          "rule": "values",
          "values": [
            "INTELLIGENT_PERIPHERAL",
            "IP_NETWORK_EQUIPMENT",
            "OPTICAL_NETWORK_UNIT"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCCURVESEGMENT": {
      "fields": 5,
      "referenceFields": 5,
      "rules": [
        {
          "field": 2,
          "rule": "keywords",
          "values": [
            "IFCNONNEGATIVELENGTHMEASURE"
          ],
          "why": "SegmentStart admits types IFC4X3_ADD2's SegmentStart does not"
        },
        {
          "field": 3,
          "rule": "keywords",
          "values": [
            "IFCNONNEGATIVELENGTHMEASURE"
          ],
          "why": "SegmentLength admits types IFC4X3_ADD2's SegmentLength does not"
        }
      ]
    },
    "IFCDERIVEDUNIT": {
      "fields": 3,
      "referenceFields": 4,
      "rules": []
    },
    "IFCDOOR": {
      "fields": 13,
      "referenceFields": 13,
      "rules": [
        {
          "field": 11,
          "rule": "values",
          "values": [
            "DOUBLE_PANEL_DOUBLE_SWING",
            "DOUBLE_PANEL_FOLDING",
            "DOUBLE_PANEL_LIFTING_VERTICAL",
            "DOUBLE_PANEL_SINGLE_SWING",
            "DOUBLE_PANEL_SINGLE_SWING_OPPOSITE_LEFT",
            "DOUBLE_PANEL_SINGLE_SWING_OPPOSITE_RIGHT",
            "DOUBLE_PANEL_SLIDING",
            "REVOLVING_HORIZONTAL"
          ],
          "why": "OperationType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCDOORSTANDARDCASE": {
      "fields": 13,
      "referenceFields": 13,
      "rules": [
        {
          "field": 10,
          "rule": "values",
          "values": [
            "BOOM_BARRIER",
            "TURNSTILE"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        },
        {
          "field": 11,
          "rule": "values",
          "values": [
            "DOUBLE_PANEL_DOUBLE_SWING",
            "DOUBLE_PANEL_FOLDING",
            "DOUBLE_PANEL_LIFTING_VERTICAL",
            "DOUBLE_PANEL_SINGLE_SWING",
            "DOUBLE_PANEL_SINGLE_SWING_OPPOSITE_LEFT",
            "DOUBLE_PANEL_SINGLE_SWING_OPPOSITE_RIGHT",
            "DOUBLE_PANEL_SLIDING",
            "LIFTING_HORIZONTAL",
            "LIFTING_VERTICAL_LEFT",
            "LIFTING_VERTICAL_RIGHT",
            "REVOLVING_HORIZONTAL",
            "REVOLVING_VERTICAL"
          ],
          "why": "OperationType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCDOORTYPE": {
      "fields": 13,
      "referenceFields": 13,
      "rules": [
        {
          "field": 10,
          "rule": "values",
          "values": [
            "DOUBLE_PANEL_DOUBLE_SWING",
            "DOUBLE_PANEL_FOLDING",
            "DOUBLE_PANEL_LIFTING_VERTICAL",
            "DOUBLE_PANEL_SINGLE_SWING",
            "DOUBLE_PANEL_SINGLE_SWING_OPPOSITE_LEFT",
            "DOUBLE_PANEL_SINGLE_SWING_OPPOSITE_RIGHT",
            "DOUBLE_PANEL_SLIDING",
            "REVOLVING_HORIZONTAL"
          ],
          "why": "OperationType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCFACILITYPART": {
      "fields": 11,
      "referenceFields": 10,
      "rules": [
        {
          "field": 9,
          "rule": "keywords",
          "values": [
            "IFCBRIDGEPARTTYPEENUM",
            "IFCFACILITYPARTCOMMONTYPEENUM",
            "IFCMARINEPARTTYPEENUM",
            "IFCRAILWAYPARTTYPEENUM",
            "IFCROADPARTTYPEENUM"
          ],
          "why": "PredefinedType admits types IFC4X3_ADD2's UsageType does not"
        },
        {
          "field": 10,
          "rule": "absent",
          "why": "UsageType has no IFC4X3_ADD2 counterpart"
        }
      ],
      "abstractInReference": true
    },
    "IFCFIXEDREFERENCESWEPTAREASOLID": {
      "fields": 6,
      "referenceFields": 6,
      "rules": [
        {
          "field": 3,
          "rule": "keywords",
          "values": [
            "IFCNONNEGATIVELENGTHMEASURE"
          ],
          "why": "StartParam admits types IFC4X3_ADD2's StartParam does not"
        },
        {
          "field": 4,
          "rule": "keywords",
          "values": [
            "IFCNONNEGATIVELENGTHMEASURE"
          ],
          "why": "EndParam admits types IFC4X3_ADD2's EndParam does not"
        }
      ]
    },
    "IFCIMPACTPROTECTIONDEVICE": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "keywords",
          "values": [
            "IFCVIBRATIONDAMPERTYPEENUM",
            "IFCVIBRATIONISOLATORTYPEENUM"
          ],
          "why": "PredefinedType admits types IFC4X3_ADD2's PredefinedType does not"
        }
      ]
    },
    "IFCIMPACTPROTECTIONDEVICETYPE": {
      "fields": 10,
      "referenceFields": 10,
      "rules": [
        {
          "field": 9,
          "rule": "keywords",
          "values": [
            "IFCVIBRATIONDAMPERTYPEENUM",
            "IFCVIBRATIONISOLATORTYPEENUM"
          ],
          "why": "PredefinedType admits types IFC4X3_ADD2's PredefinedType does not"
        }
      ]
    },
    "IFCKERB": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "absent",
          "why": "Mountable is PredefinedType in IFC4X3_ADD2"
        }
      ]
    },
    "IFCKERBTYPE": {
      "fields": 10,
      "referenceFields": 10,
      "rules": [
        {
          "field": 9,
          "rule": "never",
          "why": "Mountable is PredefinedType in IFC4X3_ADD2"
        }
      ]
    },
    "IFCMAPCONVERSION": {
      "fields": 10,
      "referenceFields": 8,
      "rules": [
        {
          "field": 8,
          "rule": "absent",
          "why": "ScaleY has no IFC4X3_ADD2 counterpart"
        },
        {
          "field": 9,
          "rule": "absent",
          "why": "ScaleZ has no IFC4X3_ADD2 counterpart"
        }
      ]
    },
    "IFCMARINEFACILITY": {
      "fields": 10,
      "referenceFields": 10,
      "rules": [
        {
          "field": 9,
          "rule": "values",
          "values": [
            "EMBANKMENT"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCMEMBERSTANDARDCASE": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "values",
          "values": [
            "ARCH_SEGMENT",
            "STAY_CABLE",
            "STIFFENING_RIB",
            "STRUCTURALCABLE",
            "SUSPENDER",
            "SUSPENSION_CABLE",
            "TIEBAR"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCMOBILETELECOMMUNICATIONSAPPLIANCE": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "values",
          "values": [
            "REMOTE_RADIO_UNIT"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCMOBILETELECOMMUNICATIONSAPPLIANCETYPE": {
      "fields": 10,
      "referenceFields": 10,
      "rules": [
        {
          "field": 9,
          "rule": "values",
          "values": [
            "REMOTE_RADIO_UNIT"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCOPENCROSSPROFILEDEF": {
      "fields": 6,
      "referenceFields": 7,
      "rules": []
    },
    "IFCPAVEMENT": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "absent",
          "why": "Flexible is PredefinedType in IFC4X3_ADD2"
        }
      ]
    },
    "IFCPAVEMENTTYPE": {
      "fields": 10,
      "referenceFields": 10,
      "rules": [
        {
          "field": 9,
          "rule": "never",
          "why": "Flexible is PredefinedType in IFC4X3_ADD2"
        }
      ]
    },
    "IFCPLATESTANDARDCASE": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "values",
          "values": [
            "BASE_PLATE",
            "COVER_PLATE",
            "FLANGE_PLATE",
            "GUSSET_PLATE",
            "SPLICE_PLATE",
            "STIFFENER_PLATE",
            "WEB_PLATE"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCPOINTBYDISTANCEEXPRESSION": {
      "fields": 5,
      "referenceFields": 5,
      "rules": [
        {
          "field": 0,
          "rule": "keywords",
          "values": [
            "IFCNONNEGATIVELENGTHMEASURE"
          ],
          "why": "DistanceAlong admits types IFC4X3_ADD2's DistanceAlong does not"
        }
      ]
    },
    "IFCREFERENT": {
      "fields": 9,
      "referenceFields": 8,
      "rules": [
        {
          "field": 8,
          "rule": "absent",
          "why": "RestartDistance has no IFC4X3_ADD2 counterpart"
        }
      ]
    },
    "IFCRELASSIGNSTOACTOR": {
      "fields": 8,
      "referenceFields": 8,
      "rules": [
        {
          "field": 5,
          "rule": "absent",
          "why": "RelatedObjectsType is RelatedObjectsType in IFC4X3_ADD2",
          "ifc4": true
        }
      ]
    },
    "IFCRELASSIGNSTOCONTROL": {
      "fields": 7,
      "referenceFields": 7,
      "rules": [
        {
          "field": 5,
          "rule": "absent",
          "why": "RelatedObjectsType is RelatedObjectsType in IFC4X3_ADD2",
          "ifc4": true
        }
      ]
    },
    "IFCRELASSIGNSTOGROUP": {
      "fields": 7,
      "referenceFields": 7,
      "rules": [
        {
          "field": 5,
          "rule": "absent",
          "why": "RelatedObjectsType is RelatedObjectsType in IFC4X3_ADD2",
          "ifc4": true
        }
      ]
    },
    "IFCRELASSIGNSTOGROUPBYFACTOR": {
      "fields": 8,
      "referenceFields": 8,
      "rules": [
        {
          "field": 5,
          "rule": "absent",
          "why": "RelatedObjectsType is RelatedObjectsType in IFC4X3_ADD2",
          "ifc4": true
        }
      ]
    },
    "IFCRELASSIGNSTOPROCESS": {
      "fields": 8,
      "referenceFields": 8,
      "rules": [
        {
          "field": 5,
          "rule": "absent",
          "why": "RelatedObjectsType is RelatedObjectsType in IFC4X3_ADD2",
          "ifc4": true
        }
      ]
    },
    "IFCRELASSIGNSTOPRODUCT": {
      "fields": 7,
      "referenceFields": 7,
      "rules": [
        {
          "field": 5,
          "rule": "absent",
          "why": "RelatedObjectsType is RelatedObjectsType in IFC4X3_ADD2",
          "ifc4": true
        }
      ]
    },
    "IFCRELASSIGNSTORESOURCE": {
      "fields": 7,
      "referenceFields": 7,
      "rules": [
        {
          "field": 5,
          "rule": "absent",
          "why": "RelatedObjectsType is RelatedObjectsType in IFC4X3_ADD2",
          "ifc4": true
        }
      ]
    },
    "IFCRELINTERFERESELEMENTS": {
      "fields": 9,
      "referenceFields": 10,
      "rules": []
    },
    "IFCSECONDORDERPOLYNOMIALSPIRAL": {
      "fields": 4,
      "referenceFields": 4,
      "rules": [
        {
          "field": 0,
          "rule": "present",
          "why": "Position is optional only here"
        }
      ]
    },
    "IFCSECTIONEDSOLIDHORIZONTAL": {
      "fields": 4,
      "referenceFields": 3,
      "rules": [
        {
          "field": 2,
          "rule": "never",
          "why": "CrossSectionPositions is CrossSectionPositions in IFC4X3_ADD2"
        },
        {
          "field": 3,
          "rule": "absent",
          "why": "FixedAxisVertical has no IFC4X3_ADD2 counterpart"
        }
      ]
    },
    "IFCSECTIONEDSURFACE": {
      "fields": 4,
      "referenceFields": 3,
      "rules": [
        {
          "field": 1,
          "rule": "never",
          "why": "CrossSectionPositions is CrossSectionPositions in IFC4X3_ADD2"
        },
        {
          "field": 3,
          "rule": "absent",
          "why": "FixedAxisVertical has no IFC4X3_ADD2 counterpart"
        }
      ]
    },
    "IFCSLABELEMENTEDCASE": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "values",
          "values": [
            "APPROACH_SLAB",
            "PAVING",
            "SIDEWALK",
            "TRACKSLAB",
            "WEARING"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCSLABSTANDARDCASE": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "values",
          "values": [
            "APPROACH_SLAB",
            "PAVING",
            "SIDEWALK",
            "TRACKSLAB",
            "WEARING"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCSURFACECURVESWEPTAREASOLID": {
      "fields": 6,
      "referenceFields": 6,
      "rules": [
        {
          "field": 3,
          "rule": "keywords",
          "values": [
            "IFCNONNEGATIVELENGTHMEASURE"
          ],
          "why": "StartParam admits types IFC4X3_ADD2's StartParam does not"
        },
        {
          "field": 4,
          "rule": "keywords",
          "values": [
            "IFCNONNEGATIVELENGTHMEASURE"
          ],
          "why": "EndParam admits types IFC4X3_ADD2's EndParam does not"
        }
      ]
    },
    "IFCTHIRDORDERPOLYNOMIALSPIRAL": {
      "fields": 4,
      "referenceFields": 5,
      "rules": [
        {
          "field": 0,
          "rule": "present",
          "why": "Position is optional only here"
        }
      ]
    },
    "IFCTRANSPORTELEMENT": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "absent",
          "why": "PredefinedType is PredefinedType in IFC4X3_ADD2"
        }
      ]
    },
    "IFCTRANSPORTELEMENTTYPE": {
      "fields": 10,
      "referenceFields": 10,
      "rules": [
        {
          "field": 9,
          "rule": "never",
          "why": "PredefinedType is PredefinedType in IFC4X3_ADD2"
        }
      ]
    },
    "IFCVIBRATIONDAMPERTYPE": {
      "fields": 10,
      "referenceFields": 10,
      "rules": [
        {
          "field": 9,
          "rule": "present",
          "why": "PredefinedType is optional only here"
        }
      ]
    },
    "IFCVIRTUALELEMENT": {
      "fields": 8,
      "referenceFields": 9,
      "rules": []
    },
    "IFCWALLELEMENTEDCASE": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "values",
          "values": [
            "RETAININGWALL",
            "WAVEWALL"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    }
  },
  "IFC4X3_RC4": {
    "IFCANNOTATION": {
      "fields": 8,
      "referenceFields": 8,
      "rules": [
        {
          "field": 7,
          "rule": "values",
          "values": [
            "ASBUILTAREA",
            "ASBUILTLINE",
            "ASBUILTPOINT",
            "ASSUMEDAREA",
            "ASSUMEDLINE",
            "ASSUMEDPOINT",
            "NON_PHYSICAL_SIGNAL",
            "SUPERELEVATIONEVENT",
            "WIDTHEVENT"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCBEAMSTANDARDCASE": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "values",
          "values": [
            "CORNICE",
            "DIAPHRAGM",
            "EDGEBEAM",
            "GIRDER_SEGMENT",
            "HATSTONE",
            "PIERCAP"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCBUILDINGSYSTEM": {
      "fields": 7,
      "referenceFields": 7,
      "rules": [
        {
          "field": 5,
          "rule": "values",
          "values": [
            "EROSIONPREVENTION",
            "PRESTRESSING",
            "REINFORCING"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCCLOTHOID": {
      "fields": 2,
      "referenceFields": 2,
      "rules": [
        {
          "field": 0,
          "rule": "present",
          "why": "Position is optional only here"
        }
      ]
    },
    "IFCCOLUMNSTANDARDCASE": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "values",
          "values": [
            "PIERSTEM",
            "PIERSTEM_SEGMENT",
            "STANDCOLUMN"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCCURVESEGMENT": {
      "fields": 5,
      "referenceFields": 5,
      "rules": [
        {
          "field": 2,
          "rule": "keywords",
          "values": [
            "IFCNONNEGATIVELENGTHMEASURE"
          ],
          "why": "SegmentStart admits types IFC4X3_ADD2's SegmentStart does not"
        },
        {
          "field": 3,
          "rule": "keywords",
          "values": [
            "IFCNONNEGATIVELENGTHMEASURE"
          ],
          "why": "SegmentLength admits types IFC4X3_ADD2's SegmentLength does not"
        }
      ]
    },
    "IFCDERIVEDUNIT": {
      "fields": 3,
      "referenceFields": 4,
      "rules": []
    },
    "IFCDIRECTRIXDERIVEDREFERENCESWEPTAREASOLID": {
      "fields": 6,
      "referenceFields": 6,
      "rules": [
        {
          "field": 3,
          "rule": "keywords",
          "values": [
            "IFCNONNEGATIVELENGTHMEASURE"
          ],
          "why": "StartParam admits types IFC4X3_ADD2's StartParam does not"
        },
        {
          "field": 4,
          "rule": "keywords",
          "values": [
            "IFCNONNEGATIVELENGTHMEASURE"
          ],
          "why": "EndParam admits types IFC4X3_ADD2's EndParam does not"
        }
      ]
    },
    "IFCDOOR": {
      "fields": 13,
      "referenceFields": 13,
      "rules": [
        {
          "field": 11,
          "rule": "values",
          "values": [
            "DOUBLE_PANEL_DOUBLE_SWING",
            "DOUBLE_PANEL_FOLDING",
            "DOUBLE_PANEL_LIFTING_VERTICAL",
            "DOUBLE_PANEL_SINGLE_SWING",
            "DOUBLE_PANEL_SINGLE_SWING_OPPOSITE_LEFT",
            "DOUBLE_PANEL_SINGLE_SWING_OPPOSITE_RIGHT",
            "DOUBLE_PANEL_SLIDING",
            "REVOLVING_HORIZONTAL"
          ],
          "why": "OperationType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCDOORSTANDARDCASE": {
      "fields": 13,
      "referenceFields": 13,
      "rules": [
        {
          "field": 10,
          "rule": "values",
          "values": [
            "BOOM_BARRIER",
            "TURNSTILE"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        },
        {
          "field": 11,
          "rule": "values",
          "values": [
            "DOUBLE_PANEL_DOUBLE_SWING",
            "DOUBLE_PANEL_FOLDING",
            "DOUBLE_PANEL_LIFTING_VERTICAL",
            "DOUBLE_PANEL_SINGLE_SWING",
            "DOUBLE_PANEL_SINGLE_SWING_OPPOSITE_LEFT",
            "DOUBLE_PANEL_SINGLE_SWING_OPPOSITE_RIGHT",
            "DOUBLE_PANEL_SLIDING",
            "LIFTING_HORIZONTAL",
            "LIFTING_VERTICAL_LEFT",
            "LIFTING_VERTICAL_RIGHT",
            "REVOLVING_HORIZONTAL",
            "REVOLVING_VERTICAL"
          ],
          "why": "OperationType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCDOORTYPE": {
      "fields": 13,
      "referenceFields": 13,
      "rules": [
        {
          "field": 10,
          "rule": "values",
          "values": [
            "DOUBLE_PANEL_DOUBLE_SWING",
            "DOUBLE_PANEL_FOLDING",
            "DOUBLE_PANEL_LIFTING_VERTICAL",
            "DOUBLE_PANEL_SINGLE_SWING",
            "DOUBLE_PANEL_SINGLE_SWING_OPPOSITE_LEFT",
            "DOUBLE_PANEL_SINGLE_SWING_OPPOSITE_RIGHT",
            "DOUBLE_PANEL_SLIDING",
            "REVOLVING_HORIZONTAL"
          ],
          "why": "OperationType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCFACILITYPART": {
      "fields": 11,
      "referenceFields": 10,
      "rules": [
        {
          "field": 9,
          "rule": "keywords",
          "values": [
            "IFCBRIDGEPARTTYPEENUM",
            "IFCFACILITYPARTCOMMONTYPEENUM",
            "IFCMARINEPARTTYPEENUM",
            "IFCRAILWAYPARTTYPEENUM",
            "IFCROADPARTTYPEENUM"
          ],
          "why": "PredefinedType admits types IFC4X3_ADD2's UsageType does not"
        },
        {
          "field": 10,
          "rule": "absent",
          "why": "UsageType has no IFC4X3_ADD2 counterpart"
        }
      ],
      "abstractInReference": true
    },
    "IFCFIXEDREFERENCESWEPTAREASOLID": {
      "fields": 6,
      "referenceFields": 6,
      "rules": [
        {
          "field": 3,
          "rule": "keywords",
          "values": [
            "IFCNONNEGATIVELENGTHMEASURE"
          ],
          "why": "StartParam admits types IFC4X3_ADD2's StartParam does not"
        },
        {
          "field": 4,
          "rule": "keywords",
          "values": [
            "IFCNONNEGATIVELENGTHMEASURE"
          ],
          "why": "EndParam admits types IFC4X3_ADD2's EndParam does not"
        }
      ]
    },
    "IFCIMPACTPROTECTIONDEVICE": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "keywords",
          "values": [
            "IFCVIBRATIONDAMPERTYPEENUM",
            "IFCVIBRATIONISOLATORTYPEENUM"
          ],
          "why": "PredefinedType admits types IFC4X3_ADD2's PredefinedType does not"
        }
      ]
    },
    "IFCIMPACTPROTECTIONDEVICETYPE": {
      "fields": 10,
      "referenceFields": 10,
      "rules": [
        {
          "field": 9,
          "rule": "keywords",
          "values": [
            "IFCVIBRATIONDAMPERTYPEENUM",
            "IFCVIBRATIONISOLATORTYPEENUM"
          ],
          "why": "PredefinedType admits types IFC4X3_ADD2's PredefinedType does not"
        }
      ]
    },
    "IFCKERB": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "absent",
          "why": "Mountable is PredefinedType in IFC4X3_ADD2"
        }
      ]
    },
    "IFCKERBTYPE": {
      "fields": 10,
      "referenceFields": 10,
      "rules": [
        {
          "field": 9,
          "rule": "never",
          "why": "Mountable is PredefinedType in IFC4X3_ADD2"
        }
      ]
    },
    "IFCMAPCONVERSION": {
      "fields": 10,
      "referenceFields": 8,
      "rules": [
        {
          "field": 8,
          "rule": "absent",
          "why": "ScaleY has no IFC4X3_ADD2 counterpart"
        },
        {
          "field": 9,
          "rule": "absent",
          "why": "ScaleZ has no IFC4X3_ADD2 counterpart"
        }
      ]
    },
    "IFCMEMBERSTANDARDCASE": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "values",
          "values": [
            "ARCH_SEGMENT",
            "STAY_CABLE",
            "STIFFENING_RIB",
            "STRUCTURALCABLE",
            "SUSPENDER",
            "SUSPENSION_CABLE",
            "TIEBAR"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCOPENCROSSPROFILEDEF": {
      "fields": 6,
      "referenceFields": 7,
      "rules": []
    },
    "IFCPLATESTANDARDCASE": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "values",
          "values": [
            "BASE_PLATE",
            "COVER_PLATE",
            "FLANGE_PLATE",
            "GUSSET_PLATE",
            "SPLICE_PLATE",
            "STIFFENER_PLATE",
            "WEB_PLATE"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCPOINTBYDISTANCEEXPRESSION": {
      "fields": 5,
      "referenceFields": 5,
      "rules": [
        {
          "field": 0,
          "rule": "keywords",
          "values": [
            "IFCNONNEGATIVELENGTHMEASURE"
          ],
          "why": "DistanceAlong admits types IFC4X3_ADD2's DistanceAlong does not"
        }
      ]
    },
    "IFCREFERENT": {
      "fields": 9,
      "referenceFields": 8,
      "rules": [
        {
          "field": 8,
          "rule": "absent",
          "why": "RestartDistance has no IFC4X3_ADD2 counterpart"
        }
      ]
    },
    "IFCRELASSIGNSTOACTOR": {
      "fields": 8,
      "referenceFields": 8,
      "rules": [
        {
          "field": 5,
          "rule": "absent",
          "why": "RelatedObjectsType is RelatedObjectsType in IFC4X3_ADD2",
          "ifc4": true
        }
      ]
    },
    "IFCRELASSIGNSTOCONTROL": {
      "fields": 7,
      "referenceFields": 7,
      "rules": [
        {
          "field": 5,
          "rule": "absent",
          "why": "RelatedObjectsType is RelatedObjectsType in IFC4X3_ADD2",
          "ifc4": true
        }
      ]
    },
    "IFCRELASSIGNSTOGROUP": {
      "fields": 7,
      "referenceFields": 7,
      "rules": [
        {
          "field": 5,
          "rule": "absent",
          "why": "RelatedObjectsType is RelatedObjectsType in IFC4X3_ADD2",
          "ifc4": true
        }
      ]
    },
    "IFCRELASSIGNSTOGROUPBYFACTOR": {
      "fields": 8,
      "referenceFields": 8,
      "rules": [
        {
          "field": 5,
          "rule": "absent",
          "why": "RelatedObjectsType is RelatedObjectsType in IFC4X3_ADD2",
          "ifc4": true
        }
      ]
    },
    "IFCRELASSIGNSTOPROCESS": {
      "fields": 8,
      "referenceFields": 8,
      "rules": [
        {
          "field": 5,
          "rule": "absent",
          "why": "RelatedObjectsType is RelatedObjectsType in IFC4X3_ADD2",
          "ifc4": true
        }
      ]
    },
    "IFCRELASSIGNSTOPRODUCT": {
      "fields": 7,
      "referenceFields": 7,
      "rules": [
        {
          "field": 5,
          "rule": "absent",
          "why": "RelatedObjectsType is RelatedObjectsType in IFC4X3_ADD2",
          "ifc4": true
        }
      ]
    },
    "IFCRELASSIGNSTORESOURCE": {
      "fields": 7,
      "referenceFields": 7,
      "rules": [
        {
          "field": 5,
          "rule": "absent",
          "why": "RelatedObjectsType is RelatedObjectsType in IFC4X3_ADD2",
          "ifc4": true
        }
      ]
    },
    "IFCRELINTERFERESELEMENTS": {
      "fields": 10,
      "referenceFields": 10,
      "rules": [
        {
          "field": 7,
          "rule": "syntax",
          "token": "'",
          "optional": true,
          "why": "InterferenceSpace is InterferenceType in IFC4X3_ADD2"
        },
        {
          "field": 8,
          "rule": "syntax",
          "token": ".",
          "optional": false,
          "why": "InterferenceType is ImpliedOrder in IFC4X3_ADD2"
        },
        {
          "field": 9,
          "rule": "syntax",
          "token": "#",
          "optional": true,
          "why": "ImpliedOrder is InterferenceSpace in IFC4X3_ADD2"
        }
      ]
    },
    "IFCSECONDORDERPOLYNOMIALSPIRAL": {
      "fields": 4,
      "referenceFields": 4,
      "rules": [
        {
          "field": 0,
          "rule": "present",
          "why": "Position is optional only here"
        }
      ]
    },
    "IFCSECTIONEDSOLIDHORIZONTAL": {
      "fields": 4,
      "referenceFields": 3,
      "rules": [
        {
          "field": 3,
          "rule": "absent",
          "why": "FixedAxisVertical has no IFC4X3_ADD2 counterpart"
        }
      ]
    },
    "IFCSECTIONEDSURFACE": {
      "fields": 4,
      "referenceFields": 3,
      "rules": [
        {
          "field": 1,
          "rule": "never",
          "why": "CrossSectionPositions is CrossSectionPositions in IFC4X3_ADD2"
        },
        {
          "field": 3,
          "rule": "absent",
          "why": "FixedAxisVertical has no IFC4X3_ADD2 counterpart"
        }
      ]
    },
    "IFCSEVENTHORDERPOLYNOMIALSPIRAL": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 0,
          "rule": "present",
          "why": "Position is optional only here"
        }
      ]
    },
    "IFCSLABELEMENTEDCASE": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "values",
          "values": [
            "APPROACH_SLAB",
            "PAVING",
            "SIDEWALK",
            "TRACKSLAB",
            "WEARING"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCSLABSTANDARDCASE": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "values",
          "values": [
            "APPROACH_SLAB",
            "PAVING",
            "SIDEWALK",
            "TRACKSLAB",
            "WEARING"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCSURFACECURVESWEPTAREASOLID": {
      "fields": 6,
      "referenceFields": 6,
      "rules": [
        {
          "field": 3,
          "rule": "keywords",
          "values": [
            "IFCNONNEGATIVELENGTHMEASURE"
          ],
          "why": "StartParam admits types IFC4X3_ADD2's StartParam does not"
        },
        {
          "field": 4,
          "rule": "keywords",
          "values": [
            "IFCNONNEGATIVELENGTHMEASURE"
          ],
          "why": "EndParam admits types IFC4X3_ADD2's EndParam does not"
        }
      ]
    },
    "IFCTHIRDORDERPOLYNOMIALSPIRAL": {
      "fields": 5,
      "referenceFields": 5,
      "rules": [
        {
          "field": 0,
          "rule": "present",
          "why": "Position is optional only here"
        }
      ]
    },
    "IFCTRANSPORTELEMENT": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "absent",
          "why": "PredefinedType is PredefinedType in IFC4X3_ADD2"
        }
      ]
    },
    "IFCTRANSPORTELEMENTTYPE": {
      "fields": 10,
      "referenceFields": 10,
      "rules": [
        {
          "field": 9,
          "rule": "never",
          "why": "PredefinedType is PredefinedType in IFC4X3_ADD2"
        }
      ]
    },
    "IFCVIBRATIONDAMPERTYPE": {
      "fields": 10,
      "referenceFields": 10,
      "rules": [
        {
          "field": 9,
          "rule": "present",
          "why": "PredefinedType is optional only here"
        }
      ]
    },
    "IFCVIRTUALELEMENT": {
      "fields": 8,
      "referenceFields": 9,
      "rules": []
    },
    "IFCWALLELEMENTEDCASE": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "values",
          "values": [
            "RETAININGWALL",
            "WAVEWALL"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    }
  },
  "IFC4X3": {
    "IFCANNOTATION": {
      "fields": 8,
      "referenceFields": 8,
      "rules": [
        {
          "field": 7,
          "rule": "values",
          "values": [
            "ASBUILTAREA",
            "ASBUILTLINE",
            "ASBUILTPOINT",
            "ASSUMEDAREA",
            "ASSUMEDLINE",
            "ASSUMEDPOINT",
            "NON_PHYSICAL_SIGNAL",
            "SUPERELEVATIONEVENT",
            "WIDTHEVENT"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCBUILDINGSYSTEM": {
      "fields": 7,
      "referenceFields": 7,
      "rules": [
        {
          "field": 5,
          "rule": "values",
          "values": [
            "EROSIONPREVENTION",
            "PRESTRESSING",
            "REINFORCING"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCCLOTHOID": {
      "fields": 2,
      "referenceFields": 2,
      "rules": [
        {
          "field": 0,
          "rule": "present",
          "why": "Position is optional only here"
        }
      ]
    },
    "IFCCOSINESPIRAL": {
      "fields": 3,
      "referenceFields": 3,
      "rules": [
        {
          "field": 0,
          "rule": "present",
          "why": "Position is optional only here"
        }
      ]
    },
    "IFCCURVESEGMENT": {
      "fields": 5,
      "referenceFields": 5,
      "rules": [
        {
          "field": 2,
          "rule": "keywords",
          "values": [
            "IFCNONNEGATIVELENGTHMEASURE"
          ],
          "why": "SegmentStart admits types IFC4X3_ADD2's SegmentStart does not"
        },
        {
          "field": 3,
          "rule": "keywords",
          "values": [
            "IFCNONNEGATIVELENGTHMEASURE"
          ],
          "why": "SegmentLength admits types IFC4X3_ADD2's SegmentLength does not"
        }
      ]
    },
    "IFCDIRECTRIXDERIVEDREFERENCESWEPTAREASOLID": {
      "fields": 6,
      "referenceFields": 6,
      "rules": [
        {
          "field": 3,
          "rule": "keywords",
          "values": [
            "IFCNONNEGATIVELENGTHMEASURE"
          ],
          "why": "StartParam admits types IFC4X3_ADD2's StartParam does not"
        },
        {
          "field": 4,
          "rule": "keywords",
          "values": [
            "IFCNONNEGATIVELENGTHMEASURE"
          ],
          "why": "EndParam admits types IFC4X3_ADD2's EndParam does not"
        }
      ]
    },
    "IFCDOOR": {
      "fields": 13,
      "referenceFields": 13,
      "rules": [
        {
          "field": 11,
          "rule": "values",
          "values": [
            "DOUBLE_PANEL_DOUBLE_SWING",
            "DOUBLE_PANEL_FOLDING",
            "DOUBLE_PANEL_LIFTING_VERTICAL",
            "DOUBLE_PANEL_SINGLE_SWING",
            "DOUBLE_PANEL_SINGLE_SWING_OPPOSITE_LEFT",
            "DOUBLE_PANEL_SINGLE_SWING_OPPOSITE_RIGHT",
            "DOUBLE_PANEL_SLIDING",
            "REVOLVING_HORIZONTAL"
          ],
          "why": "OperationType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCDOORTYPE": {
      "fields": 13,
      "referenceFields": 13,
      "rules": [
        {
          "field": 10,
          "rule": "values",
          "values": [
            "DOUBLE_PANEL_DOUBLE_SWING",
            "DOUBLE_PANEL_FOLDING",
            "DOUBLE_PANEL_LIFTING_VERTICAL",
            "DOUBLE_PANEL_SINGLE_SWING",
            "DOUBLE_PANEL_SINGLE_SWING_OPPOSITE_LEFT",
            "DOUBLE_PANEL_SINGLE_SWING_OPPOSITE_RIGHT",
            "DOUBLE_PANEL_SLIDING",
            "REVOLVING_HORIZONTAL"
          ],
          "why": "OperationType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCFIXEDREFERENCESWEPTAREASOLID": {
      "fields": 6,
      "referenceFields": 6,
      "rules": [
        {
          "field": 3,
          "rule": "keywords",
          "values": [
            "IFCNONNEGATIVELENGTHMEASURE"
          ],
          "why": "StartParam admits types IFC4X3_ADD2's StartParam does not"
        },
        {
          "field": 4,
          "rule": "keywords",
          "values": [
            "IFCNONNEGATIVELENGTHMEASURE"
          ],
          "why": "EndParam admits types IFC4X3_ADD2's EndParam does not"
        }
      ]
    },
    "IFCINDEXEDPOLYCURVE": {
      "fields": 3,
      "referenceFields": 3,
      "rules": [
        {
          "field": 2,
          "rule": "values",
          "values": [
            "U"
          ],
          "why": "SelfIntersect has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCKERB": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "absent",
          "why": "Mountable is PredefinedType in IFC4X3_ADD2"
        }
      ]
    },
    "IFCKERBTYPE": {
      "fields": 10,
      "referenceFields": 10,
      "rules": [
        {
          "field": 9,
          "rule": "never",
          "why": "Mountable is PredefinedType in IFC4X3_ADD2"
        }
      ]
    },
    "IFCMAPCONVERSION": {
      "fields": 10,
      "referenceFields": 8,
      "rules": [
        {
          "field": 8,
          "rule": "absent",
          "why": "ScaleY has no IFC4X3_ADD2 counterpart"
        },
        {
          "field": 9,
          "rule": "absent",
          "why": "ScaleZ has no IFC4X3_ADD2 counterpart"
        }
      ]
    },
    "IFCPOINTBYDISTANCEEXPRESSION": {
      "fields": 5,
      "referenceFields": 5,
      "rules": [
        {
          "field": 0,
          "rule": "keywords",
          "values": [
            "IFCNONNEGATIVELENGTHMEASURE"
          ],
          "why": "DistanceAlong admits types IFC4X3_ADD2's DistanceAlong does not"
        }
      ]
    },
    "IFCRAILWAYPART": {
      "fields": 11,
      "referenceFields": 11,
      "rules": [
        {
          "field": 10,
          "rule": "values",
          "values": [
            "DILATATIONSUPERSTRUCTURE",
            "LINESIDESTRUCTURE",
            "LINESIDESTRUCTUREPART",
            "PLAINTRACKSUPERSTRUCTURE",
            "SUPERSTRUCTURE",
            "TRACKSTRUCTURE",
            "TRACKSTRUCTUREPART",
            "TURNOUTSUPERSTRUCTURE"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCRELASSIGNSTOACTOR": {
      "fields": 8,
      "referenceFields": 8,
      "rules": [
        {
          "field": 5,
          "rule": "absent",
          "why": "RelatedObjectsType is RelatedObjectsType in IFC4X3_ADD2",
          "ifc4": true
        }
      ]
    },
    "IFCRELASSIGNSTOCONTROL": {
      "fields": 7,
      "referenceFields": 7,
      "rules": [
        {
          "field": 5,
          "rule": "absent",
          "why": "RelatedObjectsType is RelatedObjectsType in IFC4X3_ADD2",
          "ifc4": true
        }
      ]
    },
    "IFCRELASSIGNSTOGROUP": {
      "fields": 7,
      "referenceFields": 7,
      "rules": [
        {
          "field": 5,
          "rule": "absent",
          "why": "RelatedObjectsType is RelatedObjectsType in IFC4X3_ADD2",
          "ifc4": true
        }
      ]
    },
    "IFCRELASSIGNSTOGROUPBYFACTOR": {
      "fields": 8,
      "referenceFields": 8,
      "rules": [
        {
          "field": 5,
          "rule": "absent",
          "why": "RelatedObjectsType is RelatedObjectsType in IFC4X3_ADD2",
          "ifc4": true
        }
      ]
    },
    "IFCRELASSIGNSTOPROCESS": {
      "fields": 8,
      "referenceFields": 8,
      "rules": [
        {
          "field": 5,
          "rule": "absent",
          "why": "RelatedObjectsType is RelatedObjectsType in IFC4X3_ADD2",
          "ifc4": true
        }
      ]
    },
    "IFCRELASSIGNSTOPRODUCT": {
      "fields": 7,
      "referenceFields": 7,
      "rules": [
        {
          "field": 5,
          "rule": "absent",
          "why": "RelatedObjectsType is RelatedObjectsType in IFC4X3_ADD2",
          "ifc4": true
        }
      ]
    },
    "IFCRELASSIGNSTORESOURCE": {
      "fields": 7,
      "referenceFields": 7,
      "rules": [
        {
          "field": 5,
          "rule": "absent",
          "why": "RelatedObjectsType is RelatedObjectsType in IFC4X3_ADD2",
          "ifc4": true
        }
      ]
    },
    "IFCRELINTERFERESELEMENTS": {
      "fields": 10,
      "referenceFields": 10,
      "rules": [
        {
          "field": 7,
          "rule": "syntax",
          "token": "'",
          "optional": true,
          "why": "InterferenceSpace is InterferenceType in IFC4X3_ADD2"
        },
        {
          "field": 8,
          "rule": "syntax",
          "token": ".",
          "optional": false,
          "why": "InterferenceType is ImpliedOrder in IFC4X3_ADD2"
        },
        {
          "field": 9,
          "rule": "syntax",
          "token": "#",
          "optional": true,
          "why": "ImpliedOrder is InterferenceSpace in IFC4X3_ADD2"
        }
      ]
    },
    "IFCSECONDORDERPOLYNOMIALSPIRAL": {
      "fields": 4,
      "referenceFields": 4,
      "rules": [
        {
          "field": 0,
          "rule": "present",
          "why": "Position is optional only here"
        }
      ]
    },
    "IFCSEVENTHORDERPOLYNOMIALSPIRAL": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 0,
          "rule": "present",
          "why": "Position is optional only here"
        }
      ]
    },
    "IFCSINESPIRAL": {
      "fields": 4,
      "referenceFields": 4,
      "rules": [
        {
          "field": 0,
          "rule": "present",
          "why": "Position is optional only here"
        }
      ]
    },
    "IFCSURFACECURVESWEPTAREASOLID": {
      "fields": 6,
      "referenceFields": 6,
      "rules": [
        {
          "field": 3,
          "rule": "keywords",
          "values": [
            "IFCNONNEGATIVELENGTHMEASURE"
          ],
          "why": "StartParam admits types IFC4X3_ADD2's StartParam does not"
        },
        {
          "field": 4,
          "rule": "keywords",
          "values": [
            "IFCNONNEGATIVELENGTHMEASURE"
          ],
          "why": "EndParam admits types IFC4X3_ADD2's EndParam does not"
        }
      ]
    },
    "IFCTHIRDORDERPOLYNOMIALSPIRAL": {
      "fields": 5,
      "referenceFields": 5,
      "rules": [
        {
          "field": 0,
          "rule": "present",
          "why": "Position is optional only here"
        }
      ]
    },
    "IFCTRIANGULATEDFACESET": {
      "fields": 5,
      "referenceFields": 5,
      "rules": [
        {
          "field": 1,
          "rule": "syntax",
          "token": "(",
          "optional": true,
          "why": "Closed is Normals in IFC4X3_ADD2"
        },
        {
          "field": 2,
          "rule": "syntax",
          "token": ".",
          "optional": true,
          "why": "Normals is Closed in IFC4X3_ADD2"
        }
      ]
    },
    "IFCTRIANGULATEDIRREGULARNETWORK": {
      "fields": 6,
      "referenceFields": 6,
      "rules": [
        {
          "field": 1,
          "rule": "syntax",
          "token": "(",
          "optional": true,
          "why": "Closed is Normals in IFC4X3_ADD2"
        },
        {
          "field": 2,
          "rule": "syntax",
          "token": ".",
          "optional": true,
          "why": "Normals is Closed in IFC4X3_ADD2"
        }
      ]
    },
    "IFCVIBRATIONDAMPER": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 8,
          "rule": "values",
          "values": [
            "BACKDRAFTDAMPER",
            "BALANCINGDAMPER",
            "BLASTDAMPER",
            "CONTROLDAMPER",
            "FIREDAMPER",
            "FIRESMOKEDAMPER",
            "FUMEHOODEXHAUST",
            "GRAVITYDAMPER",
            "GRAVITYRELIEFDAMPER",
            "RELIEFDAMPER",
            "SMOKEDAMPER"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    }
  },
  "IFC4X3_TC1": {
    "IFCANNOTATION": {
      "fields": 8,
      "referenceFields": 8,
      "rules": [
        {
          "field": 7,
          "rule": "values",
          "values": [
            "ASBUILTAREA",
            "ASBUILTLINE",
            "ASBUILTPOINT",
            "ASSUMEDAREA",
            "ASSUMEDLINE",
            "ASSUMEDPOINT",
            "NON_PHYSICAL_SIGNAL",
            "SUPERELEVATIONEVENT",
            "WIDTHEVENT"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCCLOTHOID": {
      "fields": 2,
      "referenceFields": 2,
      "rules": [
        {
          "field": 0,
          "rule": "present",
          "why": "Position is optional only here"
        }
      ]
    },
    "IFCCOSINESPIRAL": {
      "fields": 3,
      "referenceFields": 3,
      "rules": [
        {
          "field": 0,
          "rule": "present",
          "why": "Position is optional only here"
        }
      ]
    },
    "IFCCURVESEGMENT": {
      "fields": 5,
      "referenceFields": 5,
      "rules": [
        {
          "field": 2,
          "rule": "keywords",
          "values": [
            "IFCNONNEGATIVELENGTHMEASURE"
          ],
          "why": "SegmentStart admits types IFC4X3_ADD2's SegmentStart does not"
        },
        {
          "field": 3,
          "rule": "keywords",
          "values": [
            "IFCNONNEGATIVELENGTHMEASURE"
          ],
          "why": "SegmentLength admits types IFC4X3_ADD2's SegmentLength does not"
        }
      ]
    },
    "IFCDIRECTRIXDERIVEDREFERENCESWEPTAREASOLID": {
      "fields": 6,
      "referenceFields": 6,
      "rules": [
        {
          "field": 3,
          "rule": "keywords",
          "values": [
            "IFCNONNEGATIVELENGTHMEASURE"
          ],
          "why": "StartParam admits types IFC4X3_ADD2's StartParam does not"
        },
        {
          "field": 4,
          "rule": "keywords",
          "values": [
            "IFCNONNEGATIVELENGTHMEASURE"
          ],
          "why": "EndParam admits types IFC4X3_ADD2's EndParam does not"
        }
      ]
    },
    "IFCFIXEDREFERENCESWEPTAREASOLID": {
      "fields": 6,
      "referenceFields": 6,
      "rules": [
        {
          "field": 3,
          "rule": "keywords",
          "values": [
            "IFCNONNEGATIVELENGTHMEASURE"
          ],
          "why": "StartParam admits types IFC4X3_ADD2's StartParam does not"
        },
        {
          "field": 4,
          "rule": "keywords",
          "values": [
            "IFCNONNEGATIVELENGTHMEASURE"
          ],
          "why": "EndParam admits types IFC4X3_ADD2's EndParam does not"
        }
      ]
    },
    "IFCMAPCONVERSION": {
      "fields": 10,
      "referenceFields": 8,
      "rules": [
        {
          "field": 8,
          "rule": "absent",
          "why": "ScaleY has no IFC4X3_ADD2 counterpart"
        },
        {
          "field": 9,
          "rule": "absent",
          "why": "ScaleZ has no IFC4X3_ADD2 counterpart"
        }
      ]
    },
    "IFCPOINTBYDISTANCEEXPRESSION": {
      "fields": 5,
      "referenceFields": 5,
      "rules": [
        {
          "field": 0,
          "rule": "keywords",
          "values": [
            "IFCNONNEGATIVELENGTHMEASURE"
          ],
          "why": "DistanceAlong admits types IFC4X3_ADD2's DistanceAlong does not"
        }
      ]
    },
    "IFCRAILWAYPART": {
      "fields": 11,
      "referenceFields": 11,
      "rules": [
        {
          "field": 10,
          "rule": "values",
          "values": [
            "DILATATIONSUPERSTRUCTURE",
            "LINESIDESTRUCTURE",
            "LINESIDESTRUCTUREPART",
            "PLAINTRACKSUPERSTRUCTURE",
            "SUPERSTRUCTURE",
            "TRACKSTRUCTURE",
            "TRACKSTRUCTUREPART",
            "TURNOUTSUPERSTRUCTURE"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCSECONDORDERPOLYNOMIALSPIRAL": {
      "fields": 4,
      "referenceFields": 4,
      "rules": [
        {
          "field": 0,
          "rule": "present",
          "why": "Position is optional only here"
        }
      ]
    },
    "IFCSEVENTHORDERPOLYNOMIALSPIRAL": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 0,
          "rule": "present",
          "why": "Position is optional only here"
        }
      ]
    },
    "IFCSINESPIRAL": {
      "fields": 4,
      "referenceFields": 4,
      "rules": [
        {
          "field": 0,
          "rule": "present",
          "why": "Position is optional only here"
        }
      ]
    },
    "IFCSURFACECURVESWEPTAREASOLID": {
      "fields": 6,
      "referenceFields": 6,
      "rules": [
        {
          "field": 3,
          "rule": "keywords",
          "values": [
            "IFCNONNEGATIVELENGTHMEASURE"
          ],
          "why": "StartParam admits types IFC4X3_ADD2's StartParam does not"
        },
        {
          "field": 4,
          "rule": "keywords",
          "values": [
            "IFCNONNEGATIVELENGTHMEASURE"
          ],
          "why": "EndParam admits types IFC4X3_ADD2's EndParam does not"
        }
      ]
    },
    "IFCTHIRDORDERPOLYNOMIALSPIRAL": {
      "fields": 5,
      "referenceFields": 5,
      "rules": [
        {
          "field": 0,
          "rule": "present",
          "why": "Position is optional only here"
        }
      ]
    }
  },
  "IFC4X3_ADD1": {
    "IFCANNOTATION": {
      "fields": 8,
      "referenceFields": 8,
      "rules": [
        {
          "field": 7,
          "rule": "values",
          "values": [
            "ASBUILTAREA",
            "ASBUILTLINE",
            "ASBUILTPOINT",
            "ASSUMEDAREA",
            "ASSUMEDLINE",
            "ASSUMEDPOINT",
            "NON_PHYSICAL_SIGNAL",
            "SUPERELEVATIONEVENT",
            "WIDTHEVENT"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCCLOTHOID": {
      "fields": 2,
      "referenceFields": 2,
      "rules": [
        {
          "field": 0,
          "rule": "present",
          "why": "Position is optional only here"
        }
      ]
    },
    "IFCCOSINESPIRAL": {
      "fields": 3,
      "referenceFields": 3,
      "rules": [
        {
          "field": 0,
          "rule": "present",
          "why": "Position is optional only here"
        }
      ]
    },
    "IFCCURVESEGMENT": {
      "fields": 5,
      "referenceFields": 5,
      "rules": [
        {
          "field": 2,
          "rule": "keywords",
          "values": [
            "IFCNONNEGATIVELENGTHMEASURE"
          ],
          "why": "SegmentStart admits types IFC4X3_ADD2's SegmentStart does not"
        },
        {
          "field": 3,
          "rule": "keywords",
          "values": [
            "IFCNONNEGATIVELENGTHMEASURE"
          ],
          "why": "SegmentLength admits types IFC4X3_ADD2's SegmentLength does not"
        }
      ]
    },
    "IFCDIRECTRIXDERIVEDREFERENCESWEPTAREASOLID": {
      "fields": 6,
      "referenceFields": 6,
      "rules": [
        {
          "field": 3,
          "rule": "keywords",
          "values": [
            "IFCNONNEGATIVELENGTHMEASURE"
          ],
          "why": "StartParam admits types IFC4X3_ADD2's StartParam does not"
        },
        {
          "field": 4,
          "rule": "keywords",
          "values": [
            "IFCNONNEGATIVELENGTHMEASURE"
          ],
          "why": "EndParam admits types IFC4X3_ADD2's EndParam does not"
        }
      ]
    },
    "IFCFIXEDREFERENCESWEPTAREASOLID": {
      "fields": 6,
      "referenceFields": 6,
      "rules": [
        {
          "field": 3,
          "rule": "keywords",
          "values": [
            "IFCNONNEGATIVELENGTHMEASURE"
          ],
          "why": "StartParam admits types IFC4X3_ADD2's StartParam does not"
        },
        {
          "field": 4,
          "rule": "keywords",
          "values": [
            "IFCNONNEGATIVELENGTHMEASURE"
          ],
          "why": "EndParam admits types IFC4X3_ADD2's EndParam does not"
        }
      ]
    },
    "IFCGEOGRAPHICCRS": {
      "fields": 5,
      "referenceFields": 6,
      "rules": []
    },
    "IFCPOINTBYDISTANCEEXPRESSION": {
      "fields": 5,
      "referenceFields": 5,
      "rules": [
        {
          "field": 0,
          "rule": "keywords",
          "values": [
            "IFCNONNEGATIVELENGTHMEASURE"
          ],
          "why": "DistanceAlong admits types IFC4X3_ADD2's DistanceAlong does not"
        }
      ]
    },
    "IFCRAILWAYPART": {
      "fields": 11,
      "referenceFields": 11,
      "rules": [
        {
          "field": 10,
          "rule": "values",
          "values": [
            "DILATATIONSUPERSTRUCTURE",
            "LINESIDESTRUCTURE",
            "LINESIDESTRUCTUREPART",
            "PLAINTRACKSUPERSTRUCTURE",
            "SUPERSTRUCTURE",
            "TRACKSTRUCTURE",
            "TRACKSTRUCTUREPART",
            "TURNOUTSUPERSTRUCTURE"
          ],
          "why": "PredefinedType has values IFC4X3_ADD2 lacks"
        }
      ]
    },
    "IFCSECONDORDERPOLYNOMIALSPIRAL": {
      "fields": 4,
      "referenceFields": 4,
      "rules": [
        {
          "field": 0,
          "rule": "present",
          "why": "Position is optional only here"
        }
      ]
    },
    "IFCSEVENTHORDERPOLYNOMIALSPIRAL": {
      "fields": 9,
      "referenceFields": 9,
      "rules": [
        {
          "field": 0,
          "rule": "present",
          "why": "Position is optional only here"
        }
      ]
    },
    "IFCSINESPIRAL": {
      "fields": 4,
      "referenceFields": 4,
      "rules": [
        {
          "field": 0,
          "rule": "present",
          "why": "Position is optional only here"
        }
      ]
    },
    "IFCSURFACECURVESWEPTAREASOLID": {
      "fields": 6,
      "referenceFields": 6,
      "rules": [
        {
          "field": 3,
          "rule": "keywords",
          "values": [
            "IFCNONNEGATIVELENGTHMEASURE"
          ],
          "why": "StartParam admits types IFC4X3_ADD2's StartParam does not"
        },
        {
          "field": 4,
          "rule": "keywords",
          "values": [
            "IFCNONNEGATIVELENGTHMEASURE"
          ],
          "why": "EndParam admits types IFC4X3_ADD2's EndParam does not"
        }
      ]
    },
    "IFCTHIRDORDERPOLYNOMIALSPIRAL": {
      "fields": 5,
      "referenceFields": 5,
      "rules": [
        {
          "field": 0,
          "rule": "present",
          "why": "Position is optional only here"
        }
      ]
    }
  }
}

export default VERSION_LAYOUTS
