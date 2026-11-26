#!/bin/sh
# Uso: medir.sh <rótulo> <comando...>. Roda num scope do systemd e mostra tempo, CPU e RAM de pico
# (memory.peak do cgroup: soma de todos os processos filhos, ex.: Chrome do Remotion).
L=$1; shift
U="medir-$(date +%s%N)"
S=$(date +%s.%N)
systemd-run --user --scope --quiet --unit="$U" -p MemoryAccounting=yes /usr/bin/time -f "cpu_user=%U cpu_sys=%S cpu_pct=%P" "$@" &
P=$!
CG=""
while kill -0 $P 2>/dev/null; do
  [ -z "$CG" ] && CG=$(systemctl --user show -p ControlGroup --value "$U.scope" 2>/dev/null)
  [ -n "$CG" ] && [ -f "/sys/fs/cgroup$CG/memory.peak" ] && { PEAK=$(cat "/sys/fs/cgroup$CG/memory.peak"); CPU=$(awk '/usage_usec/{print $2}' "/sys/fs/cgroup$CG/cpu.stat"); }
  sleep 0.2
done
wait $P; RC=$?
E=$(date +%s.%N)
python3 -c "print(f'[$L] exit=$RC wall={$E-$S:.1f}s ram_pico={int('${PEAK:-0}')/2**20:.0f}MiB cpu_cgroup={int('${CPU:-0}')/1e6:.1f}s cpu_medio={int('${CPU:-0}')/1e6/($E-$S)*100:.0f}% (400%=4 núcleos)')"
