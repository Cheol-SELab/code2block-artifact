"""Run the pinned official Java implementation against controls and supplied files.

The supplied library must come from the same release. Keep the external runtime
outside the paper bundle; record its hashes in the fresh result directory.
"""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--jar',type=Path,required=True)
    parser.add_argument('--library',type=Path,required=True)
    parser.add_argument('--output',type=Path,required=True)
    parser.add_argument('models',nargs='+',type=Path)
    args=parser.parse_args()
    runner=Path(__file__).with_name('PilotCheck.java').resolve()
    args.output.mkdir(parents=True,exist_ok=False)
    good=args.output/'control-valid.sysml';bad=args.output/'control-invalid.sysml'
    good.write_text('package ControlValid { part a; }\n',encoding='utf-8')
    bad.write_text('package ControlInvalid { part a : MissingControlType; }\n',encoding='utf-8')
    files=[good.resolve(),bad.resolve(),*[p.resolve() for p in args.models]]
    command=['java','-Xmx2g','-Dfile.encoding=UTF-8','-cp',str(args.jar.resolve()),str(runner),
             str(args.library.resolve()),*[str(p) for p in files]]
    try:
        run=subprocess.run(command,capture_output=True,timeout=240,cwd=args.output.resolve())
    except subprocess.TimeoutExpired as exc:
        (args.output/'stdout.txt').write_bytes(exc.stdout or b'')
        (args.output/'stderr.txt').write_bytes(exc.stderr or b'')
        (args.output/'timeout.json').write_text(json.dumps({'command':command,'timeout_seconds':240}),encoding='utf-8')
        raise SystemExit('Pilot execution exceeded 240 seconds; partial output preserved.')
    (args.output/'stdout.txt').write_bytes(run.stdout)
    (args.output/'stderr.txt').write_bytes(run.stderr)
    results=[json.loads(line) for line in run.stdout.decode('utf-8',errors='replace').splitlines()
             if line.startswith('{"file":')]
    errors=lambda case:sum(i['severity']=='ERROR' for i in case['issues'])
    controls_ok=(len(results)==len(files) and errors(results[0])==0 and errors(results[1])>0)
    manifest={'scope':'Official Pilot Implementation diagnostic execution, with positive and negative controls',
              'command':command,'returncode':run.returncode,'controls_passed':controls_ok,
              'sha256':{str(p):hashlib.sha256(p.read_bytes()).hexdigest() for p in [runner,args.jar,*files]},
              'library_files':{p.relative_to(args.library).as_posix():hashlib.sha256(p.read_bytes()).hexdigest()
                               for p in args.library.rglob('*') if p.is_file()},
              'results':results}
    (args.output/'report.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2),encoding='utf-8')
    print(json.dumps({'returncode':run.returncode,'controls_passed':controls_ok,
                     'errors':[errors(c) for c in results]}))
    if run.returncode or not controls_ok:
        raise SystemExit('Pilot execution/control failure; inspect saved stderr and report.')


if __name__=='__main__': main()
