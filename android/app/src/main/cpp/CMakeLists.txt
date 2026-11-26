cmake_minimum_required(VERSION 3.22)
project(vybenode)

# nodejs-mobile ships libnode.so per CPU type plus Node's headers.
# NODE_DIR is passed in by app/build.gradle.kts.
include_directories(${NODE_DIR}/include/node)
add_library(libnode SHARED IMPORTED)
set_target_properties(libnode PROPERTIES IMPORTED_LOCATION ${NODE_DIR}/bin/${ANDROID_ABI}/libnode.so)

add_library(vybenode SHARED native-lib.cpp)
find_library(log-lib log)
target_link_libraries(vybenode libnode ${log-lib})
