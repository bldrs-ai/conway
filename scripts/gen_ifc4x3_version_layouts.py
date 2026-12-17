#!/usr/bin/env python3
"""Writes src/ifc/ifc4x3_ifc4_compat_gen/version_layouts.gen.ts: for each
IFC4X3-family FILE_SCHEMA spelling other than IFC4X3_ADD2, the entity
keywords whose explicit attribute layout a reader of ADD2's layout would get
wrong, and the per-record test that decides whether one record is safe
anyway (src/ifc/ifc4x3_versions.ts is the consumer and documents the rule).

Usage:
    python3 -I scripts/gen_ifc4x3_version_layouts.py <IfcOpenShell checkout>

Source. buildingSMART publishes the EXPRESS of the release candidates and
earlier 4.3 releases only on its standards server, which this repository
cannot vendor or reach from CI. IfcOpenShell carries a generated schema
definition for each of them (src/ifcparse/schemas/Ifc4x3*-schema.cpp), built
from those EXPRESS files. This script reads the attribute layouts out of
those definitions; nothing of IfcOpenShell's is copied into the output but
the facts of each schema (attribute positions, kinds, optionality). A
blobless clone is enough:

    git clone --filter=blob:none --no-checkout --depth 1 \\
        https://github.com/IfcOpenShell/IfcOpenShell

ADD2 is read from the same source rather than from scripts/schemas, so both
sides of every comparison come from one generator; IFC4 too, for the one
IFC4-only keyword the IFC4X3 route admits (IFC4_ONLY_KEYWORDS_ALLOWED_IN_IFC4X3).
"""

import json
import os
import re
import subprocess
import sys

VERSIONS = [
    ('IFC4X3_RC1', 'Ifc4x3_rc1'),
    ('IFC4X3_RC2', 'Ifc4x3_rc2'),
    ('IFC4X3_RC3', 'Ifc4x3_rc3'),
    ('IFC4X3_RC4', 'Ifc4x3_rc4'),
    ('IFC4X3', 'Ifc4x3'),
    ('IFC4X3_TC1', 'Ifc4x3_tc1'),
    ('IFC4X3_ADD1', 'Ifc4x3_add1'),
]
REFERENCE = ('IFC4X3_ADD2', 'Ifc4x3_add2')
IFC4 = ('IFC4', 'Ifc4')

# The STEP token an attribute of each kind starts with, when that is fixed
# (`None` for a select, which can be a reference, a typed value or an
# enumeration). Two kinds with different tokens let one record say which of
# two layouts it was written in (`syntax` below).
SYNTAX = {
    'aggregate': '(',
    'ref': '#',
    'enum': '.',
    'boolean': '.',
    'logical': '.',
    'real': 'n',
    'number': 'n',
    'integer': 'n',
    'string': "'",
    'binary': '"',
}


def read_schema(root, stem):
    path = f'src/ifcparse/schemas/{stem}-schema.cpp'
    try:
        src = open(os.path.join(root, path)).read()
    except FileNotFoundError:
        src = subprocess.run(['git', '-C', root, 'show', f'HEAD:{path}'],
                             check=True, capture_output=True, text=True).stdout
    return parse_schema(src)


def parse_type(text, names):
    """Parse an IfcOpenShell parameter type expression into a tuple tree."""
    text = text.strip()
    m = re.match(r'new named_type\(\w+_types\[(\d+)\]\)$', text)
    if m:
        return ('named', names[int(m.group(1))])
    m = re.match(r'new simple_type\(simple_type::(\w+)_type\)$', text)
    if m:
        return ('simple', m.group(1))
    m = re.match(r'new aggregation_type\(aggregation_type::\w+_type, -?\d+, -?\d+, (.*)\)$', text)
    if m:
        return ('aggregate', parse_type(m.group(1), names))
    raise ValueError(f'unparsed type {text}')


def parse_schema(src):
    m = re.search(r'const std::string strings\[\] = \{(.*?)\};', src, re.S)
    strings = re.findall(r'"((?:[^"\\]|\\.)*)"s', m.group(1))
    decls = list(re.finditer(r'_types\[(\d+)\] = new (\w+)\(strings\[(\d+)\], (.*)\);\n', src))
    names = {int(d.group(1)): strings[int(d.group(3))].upper() for d in decls}
    entities, types = {}, {}
    for d in decls:
        index, kind, rest = int(d.group(1)), d.group(2), d.group(4)
        name = names[index]
        if kind == 'entity':
            e = re.match(r'(true|false), \d+, \(entity\*\) (?:\w+_types\[(\d+)\]|0)$', rest)
            entities[name] = {
                'abstract': e.group(1) == 'true',
                'super': names[int(e.group(2))] if e.group(2) else None,
                'own': [], 'derived': None,
            }
        elif kind == 'enumeration_type':
            values = re.findall(r'strings\[(\d+)\]', rest)
            types[name] = ('enum', frozenset(strings[int(v)].upper() for v in values))
        elif kind == 'select_type':
            members = re.findall(r'_types\[(\d+)\]', rest)
            types[name] = ('select', [names[int(i)] for i in members])
        elif kind == 'type_declaration':
            types[name] = ('defined', parse_type(re.sub(r'^\d+, ', '', rest), names))
        else:
            raise ValueError(f'unknown declaration {kind}')
    for a in re.finditer(r'\(\(entity\*\)\w+_types\[(\d+)\]\)->set_attributes\(\{(.*?)\}, \{([a-z,]*)\}\);', src):
        entity = entities[names[int(a.group(1))]]
        for part in re.split(r'(?=new attribute\()', a.group(2)):
            if not part.startswith('new attribute('):
                continue
            am = re.match(r'new attribute\(strings\[(\d+)\], (.*), (true|false)\),?$', part.strip())
            entity['own'].append((strings[int(am.group(1))], parse_type(am.group(2), names),
                                  am.group(3) == 'true'))
        entity['derived'] = [x == 'true' for x in a.group(3).split(',')] if a.group(3) else []
    schema = {'entities': entities, 'types': types, 'subtypes': {}}
    for name, e in entities.items():
        if e['super'] is not None:
            schema['subtypes'].setdefault(e['super'], []).append(name)
    return schema


def layout(schema, name):
    """The explicit attributes of an entity, inherited first: (name, type,
    optional, derived)."""
    e = schema['entities'][name]
    attrs, at = [], name
    while at is not None:
        attrs = schema['entities'][at]['own'] + attrs
        at = schema['entities'][at]['super']
    derived = e['derived'] if e['derived'] is not None else []
    return [(n, t, o, derived[i] if i < len(derived) else False) for i, (n, t, o) in enumerate(attrs)]


def concrete_subtypes(schema, name, out):
    out.add(name)
    for sub in schema['subtypes'].get(name, []):
        concrete_subtypes(schema, sub, out)
    return out


def leaves(schema, name, out):
    """Every keyword a value of a named type can be written with: an
    entity's subtypes, a select's members, recursively; a defined type or
    an enumeration is itself."""
    if name in schema['entities']:
        return concrete_subtypes(schema, name, out)
    kind = schema['types'][name]
    if kind[0] == 'select':
        for member in kind[1]:
            leaves(schema, member, out)
    else:
        out.add(name)
    return out


def classify(schema, t):
    """Decode class of an attribute type: what a reader must expect."""
    if t[0] == 'aggregate':
        return ('aggregate', classify(schema, t[1]))
    if t[0] == 'simple':
        return (t[1],)
    name = t[1]
    if name in schema['entities']:
        return ('ref', name)
    kind = schema['types'][name]
    if kind[0] == 'defined':
        return classify(schema, kind[1])
    if kind[0] == 'enum':
        return ('enum', kind[1])
    return ('select', name)


def syntax(c):
    return SYNTAX.get(c[0])


def is_select(schema, t):
    return t[0] == 'named' and t[1] in schema['types'] and schema['types'][t[1]][0] == 'select'


def compare(vs, vt, rs, rt):
    """How a value written as vt (in vs) reads as rt (in rs):
    ('same',), ('values', enumeration values only vt has),
    ('keywords', typed-value keywords only vt has), ('typed',) when vt is a
    member of the select rt but written untyped, or ('differs',)."""
    if vt[0] == 'aggregate' or rt[0] == 'aggregate':
        if vt[0] != rt[0]:
            return ('differs',)
        inner = compare(vs, vt[1], rs, rt[1])
        return inner if inner[0] == 'same' else ('differs',)
    if is_select(vs, vt) or is_select(rs, rt):
        if vt[0] != 'named' or rt[0] != 'named':
            return ('differs',)
        # Compared by the keywords a value can carry. A name the reference
        # schema doesn't know at all is refused by the keyword gate wherever
        # it appears, so it cannot reach this attribute.
        v_leaves = leaves(vs, vt[1], set())
        r_leaves = leaves(rs, rt[1], set())
        extra = (v_leaves - r_leaves) & (set(rs['entities']) | set(rs['types']))
        if extra & set(rs['entities']):
            # A reference's target type is not known when its record is.
            return ('differs',)
        if extra:
            return ('keywords', sorted(extra))
        if not is_select(vs, vt):
            # One member of the reference's select, which a select value
            # must name: `IFCPARAMETERVALUE(0.5)`, where this schema wrote
            # `0.5`.
            return ('typed',)
        if not is_select(rs, rt) and (v_leaves - set(vs['entities'])):
            # The reverse: a typed value where the reference reads it bare.
            # (References are written alike either way.)
            return ('differs',)
        return ('same',)
    vc, rc = classify(vs, vt), classify(rs, rt)
    if vc[0] == 'ref' and rc[0] == 'ref':
        v_leaves = concrete_subtypes(vs, vc[1], set())
        r_leaves = concrete_subtypes(rs, rc[1], set())
        return ('same',) if not ((v_leaves - r_leaves) & set(rs['entities'])) else ('differs',)
    if vc[0] == 'aggregate' or rc[0] == 'aggregate':
        return compare(vs, vc_type(vt, vs), rs, vc_type(rt, rs))
    if vc[0] == 'enum' and rc[0] == 'enum':
        extra = vc[1] - rc[1]
        return ('same',) if not extra else ('values', sorted(extra))
    if vc[0] == 'boolean' and rc[0] == 'logical':
        return ('same',)
    if vc[0] == 'logical' and rc[0] == 'boolean':
        return ('values', ['U'])
    if vc[0] == rc[0] and vc[0] not in ('ref', 'enum'):
        return ('same',)
    # STEP writes every number the same way, and conway reads REAL, NUMBER
    # and INTEGER attributes with one numeric scanner, so a change between
    # them (IfcCountMeasure: NUMBER in the RCs, INTEGER in ADD2) is not a
    # change of layout.
    if {vc[0], rc[0]} <= {'real', 'number', 'integer'}:
        return ('same',)
    return ('differs',)


def vc_type(t, schema):
    """A defined type over an aggregate, unwrapped to the aggregate."""
    while t[0] == 'named' and t[1] in schema['types'] and schema['types'][t[1]][0] == 'defined':
        t = schema['types'][t[1]][1]
    return t


def field_rules(vs, v_attrs, rs, r_attrs):
    """Per-position rules for records written with v_attrs, read as r_attrs."""
    rules = []
    for i in range(max(len(v_attrs), len(r_attrs))):
        if i >= len(v_attrs):
            # The record ends before this attribute; the reader sees `$`.
            if not r_attrs[i][2]:
                rules.append({'field': i, 'rule': 'never',
                              'why': f'{r_attrs[i][0]} is required in IFC4X3_ADD2 and absent here'})
            continue
        vn, vt, vo, vd = v_attrs[i]
        if i >= len(r_attrs):
            rules.append({'field': i, 'rule': 'absent', 'why': f'{vn} has no IFC4X3_ADD2 counterpart'})
            continue
        rn, rt, ro, rd = r_attrs[i]
        if vd != rd:
            rules.append({'field': i, 'rule': 'never', 'why': f'{vn} is derived in only one of the two'})
            continue
        if vd:
            continue
        vc, rc = classify(vs, vt), classify(rs, rt)
        result = compare(vs, vt, rs, rt)
        if result[0] == 'differs':
            sv, sr = syntax(vc), syntax(rc)
            if sv is not None and sr is not None and sv != sr:
                rules.append({'field': i, 'rule': 'syntax', 'token': sr, 'optional': ro,
                              'why': f'{vn} is {rn} in IFC4X3_ADD2'})
            elif ro:
                rules.append({'field': i, 'rule': 'absent', 'why': f'{vn} is {rn} in IFC4X3_ADD2'})
            else:
                rules.append({'field': i, 'rule': 'never', 'why': f'{vn} is {rn} in IFC4X3_ADD2'})
            continue
        if result[0] == 'values':
            rules.append({'field': i, 'rule': 'values', 'values': result[1],
                          'why': f'{vn} has values IFC4X3_ADD2 lacks'})
        if result[0] == 'keywords':
            rules.append({'field': i, 'rule': 'keywords', 'values': result[1],
                          'why': f'{vn} admits types IFC4X3_ADD2\'s {rn} does not'})
        if result[0] == 'typed':
            rules.append({'field': i, 'rule': 'typed',
                          'why': f'{vn} is a select in IFC4X3_ADD2, which must name the value\'s type'})
        if vo and not ro:
            rules.append({'field': i, 'rule': 'present', 'why': f'{vn} is optional only here'})
    return rules


def main():
    root = sys.argv[1]
    reference = read_schema(root, REFERENCE[1])
    ifc4 = read_schema(root, IFC4[1])
    out = {}
    for label, stem in VERSIONS:
        schema = read_schema(root, stem)
        table = {}
        for name, entity in sorted(schema['entities'].items()):
            if entity['abstract']:
                continue
            if name in reference['entities']:
                rs = reference
            elif name in ifc4['entities']:
                rs = ifc4
            else:
                continue
            v_attrs, r_attrs = layout(schema, name), layout(rs, name)
            rules = field_rules(schema, v_attrs, rs, r_attrs)
            if name in ifc4['entities'] and rs is reference:
                # Where this version agrees with IFC4, a record IFC4 decodes
                # reads right whatever ADD2 says (see ifc4x3_versions.ts).
                i_attrs = layout(ifc4, name)
                for rule in rules:
                    i = rule['field']
                    if i < len(v_attrs) and i < len(i_attrs) and \
                            v_attrs[i][3] == i_attrs[i][3] and \
                            (v_attrs[i][3] or compare(schema, v_attrs[i][1], ifc4, i_attrs[i][1])[0] == 'same') and \
                            (i_attrs[i][2] or not v_attrs[i][2]):
                        rule['ifc4'] = True
            if rules or rs['entities'][name]['abstract'] or len(v_attrs) != len(r_attrs):
                table[name] = {
                    'fields': len(v_attrs),
                    'referenceFields': len(r_attrs),
                    'rules': rules,
                }
                if rs['entities'][name]['abstract']:
                    table[name]['abstractInReference'] = True
        out[label] = table
    revision = subprocess.run(['git', '-C', root, 'rev-parse', 'HEAD'], capture_output=True,
                              text=True).stdout.strip()
    here = os.path.dirname(os.path.abspath(__file__))
    target = os.path.join(here, '..', 'src', 'ifc', 'ifc4x3_ifc4_compat_gen', 'version_layouts.gen.ts')
    with open(target, 'w') as f:
        f.write("/* This is generated code, don't modify. Regenerate with\n"
                ' * `python3 -I scripts/gen_ifc4x3_version_layouts.py <IfcOpenShell checkout>`\n'
                f' * from IfcOpenShell {revision}\'s schema definitions. */\n'
                "import { Ifc4x3VersionLayouts } from '../ifc4x3_versions'\n\n"
                f'const VERSION_LAYOUTS: Ifc4x3VersionLayouts = {json.dumps(out, indent=2)}\n\n'
                'export default VERSION_LAYOUTS\n')
    for label, table in out.items():
        print(label, len(table), 'keywords')


if __name__ == '__main__':
    main()
