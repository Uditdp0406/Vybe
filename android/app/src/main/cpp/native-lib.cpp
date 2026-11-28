// Starts Node.js inside the app (nodejs-mobile) and sends its console output to logcat.
#include <jni.h>
#include <android/log.h>
#include <pthread.h>
#include <unistd.h>
#include <fcntl.h>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>
#include "node.h"

static int pipe_stdout[2], pipe_stderr[2];
static int log_fd = -1; // VYBE_LOG: a copy of the output the app can show on screen

static void *pump(void *arg) {
    int fd = *static_cast<int *>(arg);
    int prio = fd == pipe_stderr[0] ? ANDROID_LOG_ERROR : ANDROID_LOG_INFO;
    char buf[2048];
    ssize_t n;
    while ((n = read(fd, buf, sizeof buf - 1)) > 0) {
        if (log_fd >= 0) write(log_fd, buf, n);
        if (buf[n - 1] == '\n') n--;
        buf[n] = 0;
        __android_log_write(prio, "VybeNode", buf);
    }
    return nullptr;
}

static void redirect_output() {
    setvbuf(stdout, nullptr, _IONBF, 0);
    setvbuf(stderr, nullptr, _IONBF, 0);
    if (const char *path = getenv("VYBE_LOG")) log_fd = open(path, O_WRONLY | O_CREAT | O_APPEND, 0600);
    pipe(pipe_stdout); pipe(pipe_stderr);
    dup2(pipe_stdout[1], STDOUT_FILENO);
    dup2(pipe_stderr[1], STDERR_FILENO);
    pthread_t t1, t2;
    pthread_create(&t1, nullptr, pump, &pipe_stdout[0]); pthread_detach(t1);
    pthread_create(&t2, nullptr, pump, &pipe_stderr[0]); pthread_detach(t2);
}

extern "C" JNIEXPORT jint JNICALL
Java_app_vybe_NodeRunner_startNode(JNIEnv *env, jobject, jobjectArray arguments) {
    // Node wants all arguments in one contiguous block of memory.
    jsize argc = env->GetArrayLength(arguments);
    std::vector<std::string> args;
    size_t total = 0;
    for (jsize i = 0; i < argc; i++) {
        auto js = (jstring) env->GetObjectArrayElement(arguments, i);
        const char *s = env->GetStringUTFChars(js, nullptr);
        args.emplace_back(s);
        total += strlen(s) + 1;
        env->ReleaseStringUTFChars(js, s);
    }
    char *block = (char *) calloc(total, 1);
    std::vector<char *> argv;
    char *p = block;
    for (auto &a : args) { memcpy(p, a.c_str(), a.size()); argv.push_back(p); p += a.size() + 1; }
    redirect_output();
    return node::Start((int) argv.size(), argv.data());
}
