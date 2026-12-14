#!/usr/bin/env python3
"""IfcOpenShell side of the bake-off (see README.md).

    python3 -I ifcopenshell_runner.py <model.ifc> [threads]

Opens the model with IfcOpenShell and triangulates every product through
`ifcopenshell.geom.iterator`, which is how IfcOpenShell's own viewers and
converters (IfcConvert, Bonsai) pull a whole model's geometry. Read, parse and
geometry are timed in-process at the same boundaries as the two Node runners:

- readMs: the file read into memory, kept until the end. The Node runners keep
  their Buffer too, so all three carry the source bytes at the RSS read.
- parseMs: `ifcopenshell.open(path)`. IfcOpenShell's parser takes a path, not
  the buffer, so it reads the file again, from the page cache.
- geometryMs: the iterator over every product, copying each distinct
  triangulation's vertices and faces into Python arrays and keeping them, as
  a viewer's upload would. Like the web-ifc runner, a triangulation shared by
  several products (same `geometry.id`) is kept once.

`threads` defaults to the machine's core count. conway's NodeMT build also
uses every core, and web-ifc under Node is single-threaded (see its runner),
so the table reports each engine's own default. `cpuS` in the driver's record
shows how much of the time ran on other threads.

Prints exactly one JSON line on stdout, last, with numbers only. It never
prints the model's path, header or any entity ID, because the driver runs
private models and conway is a public repo. Everything IfcOpenShell logs goes
to the driver, which discards it unread.
"""

import array
import json
import multiprocessing
import os
import resource
import sys
import time


def main():
    if len(sys.argv) < 2:
        print('usage: ifcopenshell_runner.py <model.ifc> [threads]', file=sys.stderr)
        sys.exit(2)
    model_path = sys.argv[1]
    threads = int(sys.argv[2]) if len(sys.argv) > 2 else multiprocessing.cpu_count()

    import ifcopenshell
    import ifcopenshell.geom

    t0 = time.perf_counter()
    with open(model_path, 'rb') as f:
        data = f.read()
    read_ms = (time.perf_counter() - t0) * 1000

    t0 = time.perf_counter()
    try:
        model = ifcopenshell.open(model_path)
    except Exception:  # noqa: BLE001 - the message can carry header text
        print(json.dumps({'ok': False, 'error': 'open failed',
                          'readMs': round(read_ms)}))
        sys.exit(1)
    parse_ms = (time.perf_counter() - t0) * 1000

    settings = ifcopenshell.geom.settings()
    placed = vertices = triangles = 0
    copied_bytes = retained_bytes = 0
    retained = {}

    t0 = time.perf_counter()
    iterator = ifcopenshell.geom.iterator(settings, model, threads)
    ok = iterator.initialize()
    if ok:
        while True:
            shape = iterator.get()
            geom = shape.geometry
            # IfcOpenShell hands back flat tuples of boxed Python numbers,
            # about eight times the bytes of the packed data. Pack them into
            # float32 and uint32 arrays, as the other engines' buffers are,
            # so the retained copy (and so peak RSS) isn't inflated by the
            # runner. The tuples are dropped at the next iteration.
            verts = array.array('f', geom.verts)  # xyz per vertex
            faces = array.array('I', geom.faces)  # 3 indices per triangle
            placed += 1
            vertices += len(verts) // 3
            triangles += len(faces) // 3
            size = verts.itemsize * len(verts) + faces.itemsize * len(faces)
            copied_bytes += size
            if geom.id not in retained:
                retained[geom.id] = (verts, faces)
                retained_bytes += size
            if not iterator.next():
                break
    geometry_ms = (time.perf_counter() - t0) * 1000

    mb = 1024 * 1024
    print(json.dumps({
        'ok': True,
        'engine': 'ifcopenshell',
        'version': ifcopenshell.version,
        'threads': threads,
        # initialize() is False when no product has geometry the iterator can
        # build. That still counts as a finished run, as zero geometry.
        'iteratorInitialized': bool(ok),
        'readMs': round(read_ms),
        'parseMs': round(parse_ms),
        'geometryMs': round(geometry_ms),
        'totalMs': round(read_ms + parse_ms + geometry_ms),
        'placedGeometries': placed,
        'vertices': vertices,
        'triangles': triangles,
        'copiedMB': round(copied_bytes / mb, 1),
        'retainedMB': round(retained_bytes / mb, 1),
        'retainedGeometries': len(retained),
        'sourceMB': round(len(data) / mb, 1),
        'selfPeakRssMB': round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024, 1),
    }))
    sys.stdout.flush()
    # Skip interpreter teardown: freeing a large model's objects one by one
    # takes seconds, and it falls outside the timed phases anyway.
    os._exit(0)


if __name__ == '__main__':
    main()
