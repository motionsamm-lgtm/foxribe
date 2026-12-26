"""Checks a Premiere XML as far as that is possible without Premiere:  python bench/check_premiere.py FILE.xml [--media]
Final Cut Pro XML version 5, the format Premiere imports. Every rule here is one that makes Premiere refuse a file or show clips in the wrong place."""
import os, re, sys, urllib.parse, xml.etree.ElementTree as ET


def check(path, media=False):
    raw = open(path, 'rb').read(); text = raw.decode('utf-8'); assert text.startswith('<?xml'), 'no XML line first'; assert re.search(r'<!DOCTYPE xmeml\s*>', text), 'no DOCTYPE xmeml'
    root = ET.fromstring(text); assert root.tag == 'xmeml' and root.get('version') in ('4', '5'), root.attrib
    number = lambda n, tag: int(n.findtext(tag)); sequences = list(root.iter('sequence')); assert len(sequences) == 1, 'one sequence'; s = sequences[0]
    rates = {(r.findtext('timebase'), r.findtext('ntsc')) for r in s.iter('rate')}; base = (s.find('rate').findtext('timebase'), s.find('rate').findtext('ntsc')); assert base[0] in {'24', '25', '30', '48', '50', '60', '100', '120'} and base[1] in ('TRUE', 'FALSE'), base
    ids = [n.get('id') for n in s.iter() if n.get('id') and len(n)]; assert len(ids) == len(set(ids)), 'an id is described twice'
    known = {n.get('id') for n in s.iter('file') if len(n)}; assert all(n.get('id') in known for n in s.iter('file')), 'a clip points to a file that is not described'
    first = {}
    for n in s.iter('file'):
        first.setdefault(n.get('id'), len(n) > 0)
    assert all(first.values()), 'a file is used before it is described'
    items = {n.get('id'): n for n in s.iter('clipitem')}; tracks = {'video': s.findall('./media/video/track'), 'audio': s.findall('./media/audio/track')}; assert items and (tracks['video'] or tracks['audio']), 'no clips'
    total = number(s, 'duration'); shapes = []
    for kind, list_ in tracks.items():
        for track in list_:
            at, shape = 0, []
            for c in track.findall('clipitem'):
                start, end, i, o, length = (number(c, t) for t in ('start', 'end', 'in', 'out', 'duration'))
                assert start == at, f'{kind}: a gap or overlap at {at} ({start})'; assert end > start and end - start == o - i, f'{kind}: the length on the timeline and in the recording differ'; assert 0 <= i < o <= length, f'{kind}: outside the recording'
                at = end; shape.append((start, end, i, o))
                for link in c.findall('link'):
                    other = items.get(link.findtext('linkclipref')); assert other is not None, 'a link to a clip that is not there'; assert [number(other, t) for t in ('start', 'end', 'in', 'out')] == [start, end, i, o], 'linked picture and sound are not in step'
            assert at == total, f'{kind}: ends at {at}, the sequence at {total}'; shapes.append(shape)
    assert all(x == shapes[0] for x in shapes), 'the tracks are cut in different places'; assert all(a[3] <= b[2] for a, b in zip(shapes[0], shapes[0][1:])), 'parts of the recording are repeated or out of order'
    for url in {n.text for n in s.iter('pathurl')}:
        assert re.match(r'file://localhost/', url), url; assert not re.search(r'[ "<>\\]', url), url; place = urllib.parse.unquote(url[len('file://localhost'):]); place = place[1:] if re.match(r'/[A-Za-z]:', place) else place
        if media: assert os.path.isfile(place), 'the recording is not there: ' + place
    return dict(clips=len(shapes[0]), tracks=len(shapes), frames=total, rate='/'.join(base), rates=len(rates))


if __name__ == '__main__':
    print('Premiere XML ok', check(sys.argv[1], '--media' in sys.argv))
