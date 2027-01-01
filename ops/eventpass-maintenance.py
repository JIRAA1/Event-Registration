"""Host-side Event Pass backup, disposable restore test and health sampler."""
import datetime
import fcntl
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request

os.umask(0o077)
base = Path.home() / 'eventpass-backups' / 'daily'
base.mkdir(exist_ok=True)
mode = sys.argv[1]
lock = (base / ('health.lock' if mode == 'health' else 'backup.lock')).open('a')
fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)


def query(sql):
    subprocess.run(['docker', 'exec', 'eventpass-db', 'psql', '-X', '-v', 'ON_ERROR_STOP=1',
                    '-At', '-U', 'supabase_admin', '-d', 'postgres', '-c', sql], check=True)


def cpu():
    values = list(map(int, Path('/proc/stat').read_text().splitlines()[0].split()[1:9]))
    return sum(values), values[3]+values[4]


def sample():
    total, idle = cpu()
    time.sleep(1)
    t, i = cpu()
    use = round(100*(1-(i-idle)/max(1,t-total)))
    mem = dict(line.split(':',1) for line in Path('/proc/meminfo').read_text().splitlines())
    ram = round(100*(1-int(mem['MemAvailable'].split()[0])/int(mem['MemTotal'].split()[0])))
    fs = shutil.disk_usage(base)
    disk = round(100*(1-fs.free/fs.total))
    start = time.monotonic()
    try:
        url = 'http://127.0.0.1:8080/rest/v1/rpc/browser_required'
        req = urllib.request.Request(url, data=b'{}', headers={'Content-Type':'application/json'})
        with urllib.request.urlopen(req, timeout=6) as response:
            ms = round(1000*(time.monotonic()-start)) if response.read().strip() in (b'true', b'false') else -1
    except OSError:
        ms = -1
    query(f"""insert into event_pass_private.host_health(measured,cpu,ram,disk,latency)
         values(now(),{use},{ram},{disk},{ms}) on conflict(singleton) do update set
         measured=now(),cpu=excluded.cpu,ram=excluded.ram,disk=excluded.disk,latency=excluded.latency""")


def verify():
    if shutil.disk_usage(base).free < 1024**3:
        raise RuntimeError('Backup requires 1 GiB free')
    prefix = datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%SZ-')
    folder = Path(tempfile.mkdtemp(prefix=prefix,dir=base))
    os.chdir(folder)
    print(folder, flush=True)
    with open('eventpass.dump','xb') as out:
        subprocess.run(['docker','exec','eventpass-db','pg_dump','-Fc','-U','supabase_admin','-d','postgres'],stdout=out,check=True)
    Path('SHA256SUMS').write_bytes(subprocess.check_output(['sha256sum','eventpass.dump']))
    subprocess.run(['sha256sum','-c','SHA256SUMS'],check=True)
    if mode == 'backup':
        query('insert into event_pass_private.host_health(backup) values(now()) on conflict(singleton) do update set backup=now()')
    image = subprocess.check_output(['docker','inspect','-f','{{.Image}}','eventpass-db'],text=True).strip()
    # No network, no host mounts. Test the full dump on a fresh ephemeral cluster.
    script = """
    export PGDATA=/restore/data PGHOST=/restore PGUSER=postgres
    cd /restore
    initdb --no-locale -E UTF8 --auth-local=trust --auth-host=reject >/dev/null
    pg_ctl -o "-F -k /restore -h 127.0.0.1 -c shared_buffers=16MB -c max_connections=12" -l /restore/postgres.log -w start >/dev/null
    for r in anon authenticated service_role authenticator dashboard_user supabase_admin supabase_auth_admin supabase_realtime_admin supabase_storage_admin supabase_replication_admin supabase_etl_admin supabase_read_only_user supabase_privileged_role; do createuser "$r"; done
    pg_restore -U postgres -d postgres --no-owner --no-privileges --exit-on-error
    psql -X -At -v ON_ERROR_STOP=1 -d postgres -c "select count(*) from public.users;select count(*) from public.event_registrations;select count(*) from meet.days;select count(*) from meet.entries;select count(*) from meet.codes;"
    pg_ctl -m fast -w stop >/dev/null
    """
    with open('eventpass.dump','rb') as src,open('restored.counts','x') as dest,open('restore.log','x') as log:
        subprocess.run(['docker','run','--rm','-i','--network','none','--cpus','0.45','--memory','512m',
                        '--pids-limit','80','--user','postgres','--tmpfs','/restore:rw,uid=100,gid=101,mode=0700,size=300m',
                        '--entrypoint','sh',image,'-ec',script],stdin=src,stdout=dest,stderr=log,check=True)
    print('Restore OK')
    if mode=='backup':
        query('update event_pass_private.host_health set restored=now(),failed=false where singleton')


if mode=='health':
    sample()
elif mode in ('preflight','backup'):
    try:
        verify()
    except Exception:
        if mode=='backup':
            query('insert into event_pass_private.host_health(failed) values(true) on conflict(singleton) do update set failed=true')
        raise
else:
    sys.exit('Choose health, preflight or backup')
