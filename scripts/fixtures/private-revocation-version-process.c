/*
 * Non-secret process control, NOT a browser. Compiled only into a disposable
 * directory. No network, browser storage, participant material or credentials.
 */
#include <stdio.h>
#include <string.h>
#include <signal.h>
#include <unistd.h>
#include <limits.h>

#ifndef CONTROL_VERSION
#define CONTROL_VERSION "2.53.3"
#endif
static void clean_stop(int signal_number) {
  (void)signal_number;
  _exit(0);
}

int main(int argc, char **argv) {
  if (argc != 2 || strcmp(argv[1], "--version") != 0) {
    /* Stand-in for a profile-bearing process, without opening the profile. */
    signal(SIGTERM, clean_stop);
    for (;;) pause();
  }
  char path[PATH_MAX], mode[32] = "";
  /* execFile selects argv[0] itself. Pinned probes use /proc/.../fd, so
   * locate fixture sidecars via the kernel executable link instead. The two
   * replacement controls either unlink it or rename it to <path>.owned. */
  char executable[PATH_MAX];
  ssize_t length = readlink("/proc/self/exe", executable, sizeof(executable) - 1);
  if (length < 0) return 93;
  executable[length] = '\0';
  char *deleted = strstr(executable, " (deleted)");
  if (deleted) *deleted = '\0';
  size_t size = strlen(executable);
  if (size >= 6 && strcmp(executable + size - 6, ".owned") == 0)
    executable[size - 6] = '\0';
  snprintf(path, sizeof(path), "%s.mode", executable);
  FILE *file = fopen(path, "r");
  if (!file || !fgets(mode, sizeof(mode), file)) return 90;
  fclose(file);
  snprintf(path, sizeof(path), "%s.pid", executable);
  file = fopen(path, "w");
  if (!file) return 91;
  fprintf(file, "%ld\n", (long)getpid());
  fclose(file);
  if (strcmp(mode, "malformed") == 0) {
    puts("WPE WebKit 2.53.3 (unknown)\nuntrusted extra");
    return 0;
  }
  puts("WPE WebKit " CONTROL_VERSION " (unknown)");
  fflush(stdout);
  if (strncmp(mode, "helper-", 7) == 0) {
    int ready[2];
    if (pipe(ready) != 0) return 93;
    pid_t helper = fork();
    if (helper < 0) return 94;
    if (helper == 0) {
      close(ready[0]);
      if (strcmp(mode, "helper-stdout") == 0) close(STDERR_FILENO);
      if (strcmp(mode, "helper-stderr") == 0) close(STDOUT_FILENO);
      snprintf(path, sizeof(path), "%s.helper.pid", executable);
      file = fopen(path, "w");
      if (!file) _exit(95);
      fprintf(file, "%ld\n", (long)getpid());
      fclose(file);
      if (write(ready[1], "r", 1) != 1) _exit(96);
      close(ready[1]);
      for (;;) pause();
    }
    close(ready[1]);
    char byte;
    if (read(ready[0], &byte, 1) != 1) return 97;
    close(ready[0]);
    if (strcmp(mode, "helper-killed") == 0) {
      signal(SIGTERM, SIG_IGN);
      for (;;) pause();
    }
    if (strcmp(mode, "helper-overflow") == 0) {
      signal(SIGPIPE, SIG_IGN);
      for (int i = 0; i < 16384; i++) fputc('x', stdout);
      fflush(stdout);
      for (;;) pause();
    }
    return 0;
  }
  if (strcmp(mode, "failed") == 0) return 23;
  if (strcmp(mode, "stdout") == 0 || strcmp(mode, "stderr") == 0) {
    /* Do not let read-end teardown replace the intended SIGKILL outcome with
     * SIGPIPE, including when this fixture is used by other probe controls. */
    signal(SIGPIPE, SIG_IGN);
    FILE *stream = strcmp(mode, "stdout") == 0 ? stdout : stderr;
    for (int i = 0; i < 16384; i++) fputc('x', stream);
    fflush(stream);
    /* Stay alive so a buffer overflow must actually terminate this child. */
    for (;;) pause();
  }
  if (strcmp(mode, "stalled") == 0) {
    signal(SIGTERM, SIG_IGN);
    for (;;) pause();
  }
  return strcmp(mode, "clean") == 0 ? 0 : 92;
}
