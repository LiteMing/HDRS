"""Exercise the deployed KJS with installed Rhino, real Photon 1.1.17 and LDLib 1.0.52.

Only test copies are remapped to named symbols. No mod build or deployment occurs.
"""
import hashlib
from pathlib import Path
import subprocess

root = Path(__file__).resolve().parents[2]
# Multi-profile probes decode the two native equipment candidates as well.
for gear in ('reimu_valkyrie', 'marisa_speed_gear'):
    subprocess.run(['python', 'tools/valkyrie/build_native.py', 'tools/valkyrie/' + gear + '.json'], cwd=root, check=True)
work = Path('tests/spirit/_work/photon-script')
(root / work).mkdir(parents=True, exist_ok=True)
sha = lambda p: hashlib.sha256(p.read_bytes()).hexdigest()
photon, = (root / 'mods').glob('*photon*.jar')
ldlib, = (root / 'mods').glob('ldlib*.jar')
rhino, = (root / 'mods').glob('*rhino*.jar')
kubejs, = (root / 'mods').glob('*kubejs*.jar')
assert sha(photon) == '3bd09a759744e9e3b3e7315eaafa9dcd27945ef13331148e8b8169950560e5fb', 'Photon stable trail build is not deployed'
for source, name in [(photon, 'photon-srg.jar'), (ldlib, 'ldlib-srg.jar'), (rhino, 'rhino.jar'), (kubejs, 'kubejs-srg.jar')]:
    (root / work / name).write_bytes(source.read_bytes())
mapping = Path('D:/IdeaProjects/SmartKeyPrompts/build/createMcpToSrg/output.tsrg')
assert sha(mapping) == '246dc9d32f075e71167debb9b4ad1bb75be6a0a8584c08c5c06cc6b7b73d5d15'
fart = Path.home() / '.gradle/caches/forge_gradle/maven_downloader/net/minecraftforge/ForgeAutoRenamingTool/1.0.2/ForgeAutoRenamingTool-1.0.2-all.jar'
assert sha(fart) == 'a95a95065dc0919d3b705f9ba50404fead73b39dc2c57ac023a950855f3f5387'
mc = root.parent.parent / 'libraries/net/minecraft/client/1.20.1-20230612.114412/client-1.20.1-20230612.114412-srg.jar'
def run(name, command):
    argfile = work / (name + '.args')
    (root / argfile).write_text('\n'.join('"' + str(a).replace('\\', '/').replace('"', '\\"') + '"' for a in command[1:]), encoding='utf-8')
    with (root / work / (name + '.log')).open('wb') as log:
        result = subprocess.run([command[0], '@' + str(argfile)], cwd=root, stdout=log, stderr=subprocess.STDOUT)
    if result.returncode:
        raise RuntimeError((root / work / (name + '.log')).read_text(encoding='utf-8', errors='replace')[-12000:])
for artifact in ['ldlib', 'photon', 'kubejs']:
    run('remap-' + artifact, ['java', '-jar', fart, '--input', work / (artifact + '-srg.jar'), '--output', work / (artifact + '-named.jar'),
                             '--names', mapping, '--reverse', '--threads', '1', '--lib', mc, '--lib', work / 'ldlib-srg.jar'])
cp = Path('D:/IdeaProjects/OpenYSM-main/build/attachment-overlay/named-classpath.txt').read_text(encoding='utf-8-sig').strip()
cp = ';'.join(str(work / name) for name in ['rhino.jar', 'ldlib-named.jar', 'photon-named.jar', 'kubejs-named.jar']) + ';' + cp
(root / work / 'classpath.txt').write_text(cp, encoding='utf-8')
(root / work / 'log4j.xml').write_text('<Configuration status="OFF"><Appenders><Console name="Console"><PatternLayout pattern="%level %msg%n"/></Console></Appenders><Loggers><Root level="error"><AppenderRef ref="Console"/></Root></Loggers></Configuration>')
run('check', ['java', '-Dfile.encoding=UTF-8', '-Dlog4j2.configurationFile=' + str(work / 'log4j.xml'), '-Xverify:all', '-cp', cp,
              'tests/spirit/CheckWindcutTrail.java'])
print((root / work / 'check.log').read_text(encoding='utf-8', errors='replace'))
# Keep a separate JVM with the installed SRG Minecraft before named development dependencies.
# The full history suite above is named; this catches production-only field/method collisions.
run('check-srg', ['java', '-Dfile.encoding=UTF-8', '-Dlog4j2.configurationFile=' + str(work / 'log4j.xml'), '-Xverify:all',
                  '-cp', str(mc) + ';' + cp, 'tests/spirit/CheckWindcutSrg.java'])
print((root / work / 'check-srg.log').read_text(encoding='utf-8', errors='replace'))
