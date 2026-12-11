# sam3serve: the part grid sidecar's word search helper (scripts/part-grid/concepts.py,).
# Builds against sam3.cpp by Pierre-Antoine Bannier (MIT, github.com/PABannier/sam3.cpp), pinned to one commit.
# Windows: -DSAM3_CUDA=ON against the CUDA major the engine's PyTorch ships (its cudart/cublas are reused from torch/lib).
# macOS: Metal is on by default. Output: sam3serve(.exe) plus the ggml libraries, placed in <models>/sams/sam3cpp/bin.
cmake_minimum_required(VERSION 3.14)
project(sam3serve C CXX)
include(FetchContent)
FetchContent_Declare(sam3cpp
  GIT_REPOSITORY https://github.com/PABannier/sam3.cpp
  GIT_TAG f7ff7d03b912ecbaec51c3c109372e2968044ae7
  GIT_SUBMODULES_RECURSE TRUE)
FetchContent_MakeAvailable(sam3cpp)
add_executable(sam3serve serve.cpp)
target_link_libraries(sam3serve PRIVATE sam3)
