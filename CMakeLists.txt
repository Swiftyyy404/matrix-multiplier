cmake_minimum_required(VERSION 3.10)
project(matrix_multiplier CXX)

set(CMAKE_CXX_STANDARD 11)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
if(NOT CMAKE_BUILD_TYPE)
  set(CMAKE_BUILD_TYPE Release)
endif()

add_executable(matrix_server src/server.cpp)
if(WIN32)
  target_link_libraries(matrix_server ws2_32 shell32)
endif()

add_executable(test_core tests/test_core.cpp)
enable_testing()
add_test(NAME core COMMAND test_core)
